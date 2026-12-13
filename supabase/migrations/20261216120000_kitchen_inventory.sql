-- =============================================================================
-- Mini horeca, fase 3: compras, inventario por lotes y ventas del restaurante.
-- Lectura por miembro (RLS); escritura solo owner-api (service_role) con funciones.
-- Cada compra es un lote; vender gasta del lote más antiguo (D5). Nunca queda negativo:
-- lo que falta se apunta en la venta (shortage) y la venta se registra igual.
-- Un ingrediente sin compras no se «lleva»: ni gasta ni da faltante (D6).
-- =============================================================================

alter table public.kitchen_ingredients
  add column min_quantity numeric(12, 3) check (min_quantity is null or min_quantity >= 0);

create table public.kitchen_purchases (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  ingredient_id uuid not null,
  quantity numeric(12, 3) not null check (quantity > 0),
  remaining numeric(12, 3) not null check (remaining >= 0),
  total_minor integer not null check (total_minor >= 0 and total_minor <= 1000000000),
  bought_on date not null,
  created_at timestamptz not null default clock_timestamp(),
  constraint kitchen_purchases_remaining_le_quantity check (remaining <= quantity),
  constraint kitchen_purchases_tenant_id_id_unique unique (tenant_id, id),
  constraint kitchen_purchases_ingredient_fk foreign key (tenant_id, ingredient_id)
    references public.kitchen_ingredients (tenant_id, id) on delete cascade
);

create index kitchen_purchases_lots_idx
  on public.kitchen_purchases (tenant_id, ingredient_id, bought_on, created_at);

-- Las ventas guardan nombre y precios del momento: borrar el plato no las cambia.
create table public.kitchen_sales (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  dish_id uuid,
  dish_name text not null,
  qty integer not null check (qty between 1 and 100),
  unit_price_minor integer not null check (unit_price_minor >= 0),
  ingredients_cost_minor integer not null check (ingredients_cost_minor >= 0),
  source text not null default 'panel' check (source in ('panel', 'web')),
  order_id uuid,
  shortage jsonb not null default '[]'::jsonb,
  sold_on date not null,
  created_at timestamptz not null default clock_timestamp(),
  constraint kitchen_sales_tenant_id_id_unique unique (tenant_id, id),
  constraint kitchen_sales_dish_fk foreign key (tenant_id, dish_id)
    references public.kitchen_dishes (tenant_id, id) on delete set null (dish_id)
);

create index kitchen_sales_tenant_day_idx on public.kitchen_sales (tenant_id, sold_on);

-- De qué compra salió cada cosa (para deshacer una venta).
create table public.kitchen_sale_draws (
  sale_id uuid not null references public.kitchen_sales (id) on delete cascade,
  purchase_id uuid not null references public.kitchen_purchases (id) on delete cascade,
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  quantity numeric(12, 3) not null check (quantity > 0),
  primary key (sale_id, purchase_id)
);

alter table public.kitchen_purchases enable row level security;
alter table public.kitchen_sales enable row level security;
alter table public.kitchen_sale_draws enable row level security;

create policy kitchen_purchases_select_member on public.kitchen_purchases
  for select to authenticated using (public.is_tenant_member(tenant_id));
create policy kitchen_sales_select_member on public.kitchen_sales
  for select to authenticated using (public.is_tenant_member(tenant_id));

grant select on public.kitchen_purchases, public.kitchen_sales to authenticated;

comment on table public.kitchen_purchases is 'Mi Cocina: compras de ingredientes (cada una es un lote con lo que queda).';
comment on table public.kitchen_sales is 'Mi Cocina: platos vendidos, con nombre y precios del momento.';
comment on table public.kitchen_sale_draws is 'Mi Cocina: de qué compra salió cada ingrediente de una venta.';

-- Lo que hay de cada ingrediente. tracked = tiene al menos una compra anotada.
create view public.kitchen_stock
with (security_invoker = true) as
select i.tenant_id,
       i.id as ingredient_id,
       exists (select 1 from public.kitchen_purchases p
                where p.tenant_id = i.tenant_id and p.ingredient_id = i.id) as tracked,
       coalesce((select sum(p.remaining) from public.kitchen_purchases p
                  where p.tenant_id = i.tenant_id and p.ingredient_id = i.id), 0) as on_hand
  from public.kitchen_ingredients i;

grant select on public.kitchen_stock to authenticated;

-- «Compré»: crea el lote y deja el precio del ingrediente = total ÷ cantidad (D4).
create function public.record_kitchen_purchase(
  p_tenant uuid,
  p_ingredient uuid,
  p_quantity numeric,
  p_total_minor integer,
  p_day date
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'record_kitchen_purchase: only service_role may execute';
  end if;
  if p_quantity is null or p_quantity <= 0 then
    raise exception 'record_kitchen_purchase: quantity must be > 0' using errcode = 'check_violation';
  end if;
  perform 1 from public.kitchen_ingredients
   where tenant_id = p_tenant and id = p_ingredient for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  insert into public.kitchen_purchases (tenant_id, ingredient_id, quantity, remaining, total_minor, bought_on)
  values (p_tenant, p_ingredient, p_quantity, p_quantity, p_total_minor, p_day)
  returning id into v_id;
  update public.kitchen_ingredients
     set price_minor = round(p_total_minor / p_quantity)::integer, updated_at = clock_timestamp()
   where tenant_id = p_tenant and id = p_ingredient;
  return jsonb_build_object('status', 'saved', 'id', v_id);
end;
$$;

revoke all on function public.record_kitchen_purchase(uuid, uuid, numeric, integer, date) from public, anon, authenticated;
grant execute on function public.record_kitchen_purchase(uuid, uuid, numeric, integer, date) to service_role;

-- «Vender»: registra la venta y gasta ingredientes del lote más antiguo primero.
create function public.sell_kitchen_dish(
  p_tenant uuid,
  p_dish uuid,
  p_qty integer,
  p_source text,
  p_order uuid,
  p_day date
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dish record;
  v_item record;
  v_lot record;
  v_sale uuid;
  v_need numeric;
  v_take numeric;
  v_cost numeric := 0;
  v_shortage jsonb := '[]'::jsonb;
  v_draws jsonb := '[]'::jsonb;
  v_d jsonb;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'sell_kitchen_dish: only service_role may execute';
  end if;
  if p_qty is null or p_qty < 1 or p_qty > 100 then
    raise exception 'sell_kitchen_dish: qty out of range' using errcode = 'check_violation';
  end if;
  select id, name, sale_price_minor into v_dish
    from public.kitchen_dishes where tenant_id = p_tenant and id = p_dish;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  for v_item in
    select di.ingredient_id, di.quantity, i.name, i.price_minor
      from public.kitchen_dish_items di
      join public.kitchen_ingredients i on i.tenant_id = di.tenant_id and i.id = di.ingredient_id
     where di.tenant_id = p_tenant and di.dish_id = p_dish
     order by i.name
  loop
    v_cost := v_cost + v_item.quantity * p_qty * v_item.price_minor;
    if exists (select 1 from public.kitchen_purchases
                where tenant_id = p_tenant and ingredient_id = v_item.ingredient_id) then
      v_need := v_item.quantity * p_qty;
      for v_lot in
        select id, remaining from public.kitchen_purchases
         where tenant_id = p_tenant and ingredient_id = v_item.ingredient_id and remaining > 0
         order by bought_on, created_at, id
           for update
      loop
        exit when v_need <= 0;
        v_take := least(v_need, v_lot.remaining);
        update public.kitchen_purchases set remaining = remaining - v_take where id = v_lot.id;
        v_draws := v_draws || jsonb_build_object('purchase', v_lot.id, 'quantity', v_take);
        v_need := v_need - v_take;
      end loop;
      if v_need > 0 then
        v_shortage := v_shortage || jsonb_build_object('ingredient', v_item.name, 'missing', v_need);
      end if;
    end if;
  end loop;

  insert into public.kitchen_sales
    (tenant_id, dish_id, dish_name, qty, unit_price_minor, ingredients_cost_minor,
     source, order_id, shortage, sold_on)
  values
    (p_tenant, v_dish.id, v_dish.name, p_qty, v_dish.sale_price_minor, round(v_cost)::integer,
     coalesce(p_source, 'panel'), p_order, v_shortage, p_day)
  returning id into v_sale;

  for v_d in select * from jsonb_array_elements(v_draws) loop
    insert into public.kitchen_sale_draws (sale_id, purchase_id, tenant_id, quantity)
    values (v_sale, (v_d ->> 'purchase')::uuid, p_tenant, (v_d ->> 'quantity')::numeric)
    on conflict (sale_id, purchase_id)
      do update set quantity = public.kitchen_sale_draws.quantity + excluded.quantity;
  end loop;

  return jsonb_build_object('status', 'sold', 'sale_id', v_sale, 'shortage', v_shortage);
end;
$$;

revoke all on function public.sell_kitchen_dish(uuid, uuid, integer, text, uuid, date) from public, anon, authenticated;
grant execute on function public.sell_kitchen_dish(uuid, uuid, integer, text, uuid, date) to service_role;

-- «Deshacer»: cada ingrediente vuelve a su lote y la venta desaparece.
create function public.undo_kitchen_sale(p_tenant uuid, p_sale uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'undo_kitchen_sale: only service_role may execute';
  end if;
  select id into v_id from public.kitchen_sales
   where tenant_id = p_tenant and id = p_sale for update;
  if v_id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  update public.kitchen_purchases p
     set remaining = least(p.quantity, p.remaining + d.quantity)
    from public.kitchen_sale_draws d
   where d.sale_id = p_sale and d.purchase_id = p.id;
  delete from public.kitchen_sales where id = p_sale;
  return jsonb_build_object('status', 'undone');
end;
$$;

revoke all on function public.undo_kitchen_sale(uuid, uuid) from public, anon, authenticated;
grant execute on function public.undo_kitchen_sale(uuid, uuid) to service_role;
