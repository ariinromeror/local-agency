-- =============================================================================
-- Panel del dueño, paso 3: ingredientes con aprovecho, «dónde comprar», precio opcional,
-- compras por lote y «Contar lo que hay».
--   - yield_pct (1–100): lo que se aprovecha de cada ingrediente; el coste y lo que se gasta
--     al vender usan la cantidad bruta = cantidad × 100 ÷ aprovecho.
--   - Ingrediente sin precio: nunca da error; cuenta como coste 0 (la pantalla avisa).
--   - kitchen_purchases.kind: 'compra' (suma a «Compré») o 'conteo' (ajusta lo que hay, sin dinero).
-- =============================================================================

alter table public.kitchen_ingredients
  add column yield_pct smallint not null default 100 check (yield_pct between 1 and 100),
  add column buy_at text check (length(btrim(buy_at)) between 1 and 40),
  alter column price_minor drop not null;

alter table public.kitchen_purchases
  add column kind text not null default 'compra' check (kind in ('compra', 'conteo')),
  alter column total_minor drop not null;

-- Un conteo en 0 también es una cantidad válida (el ingrediente queda «llevado», con 0).
alter table public.kitchen_purchases drop constraint kitchen_purchases_quantity_check;
alter table public.kitchen_purchases add constraint kitchen_purchases_quantity_check check (quantity >= 0);

comment on column public.kitchen_ingredients.yield_pct is 'Mi Cocina: % que se aprovecha del ingrediente (1–100).';
comment on column public.kitchen_ingredients.buy_at is 'Mi Cocina: dónde se compra (texto libre, opcional).';
comment on column public.kitchen_purchases.kind is 'compra = dinero gastado; conteo = ajuste de lo que hay (sin dinero).';

-- Varias compras de golpe, todo o nada. El precio cambia solo en las líneas con total.
create function public.record_kitchen_purchases(p_tenant uuid, p_items jsonb, p_day date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_qty numeric;
  v_total integer;
  v_id uuid;
  v_ids jsonb := '[]'::jsonb;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'record_kitchen_purchases: only service_role may execute';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'record_kitchen_purchases: items required' using errcode = 'check_violation';
  end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := (v_item ->> 'quantity')::numeric;
    if v_qty is null or v_qty <= 0 then
      raise exception 'record_kitchen_purchases: quantity must be > 0' using errcode = 'check_violation';
    end if;
    perform 1 from public.kitchen_ingredients
     where tenant_id = p_tenant and id = (v_item ->> 'ingredient_id')::uuid for update;
    if not found then
      return jsonb_build_object('status', 'not_found');
    end if;
  end loop;
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_qty := (v_item ->> 'quantity')::numeric;
    v_total := (v_item ->> 'total_minor')::integer;
    insert into public.kitchen_purchases
      (tenant_id, ingredient_id, quantity, remaining, total_minor, bought_on, kind)
    values (p_tenant, (v_item ->> 'ingredient_id')::uuid, v_qty, v_qty, v_total, p_day, 'compra')
    returning id into v_id;
    v_ids := v_ids || to_jsonb(v_id);
    if v_total is not null then
      update public.kitchen_ingredients
         set price_minor = round(v_total / v_qty)::integer, updated_at = clock_timestamp()
       where tenant_id = p_tenant and id = (v_item ->> 'ingredient_id')::uuid;
    end if;
  end loop;
  return jsonb_build_object('status', 'saved', 'ids', v_ids);
end;
$$;

revoke all on function public.record_kitchen_purchases(uuid, jsonb, date) from public, anon, authenticated;
grant execute on function public.record_kitchen_purchases(uuid, jsonb, date) to service_role;

-- «Contar lo que hay»: deja lo contado como lo que queda. No toca el precio ni «Compré».
create function public.count_kitchen_stock(p_tenant uuid, p_counts jsonb, p_day date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c jsonb;
  v_qty numeric;
  v_ing uuid;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'count_kitchen_stock: only service_role may execute';
  end if;
  if p_counts is null or jsonb_typeof(p_counts) <> 'array' or jsonb_array_length(p_counts) = 0 then
    raise exception 'count_kitchen_stock: counts required' using errcode = 'check_violation';
  end if;
  for v_c in select * from jsonb_array_elements(p_counts) loop
    v_qty := (v_c ->> 'quantity')::numeric;
    if v_qty is null or v_qty < 0 then
      raise exception 'count_kitchen_stock: quantity must be >= 0' using errcode = 'check_violation';
    end if;
    perform 1 from public.kitchen_ingredients
     where tenant_id = p_tenant and id = (v_c ->> 'ingredient_id')::uuid for update;
    if not found then
      return jsonb_build_object('status', 'not_found');
    end if;
  end loop;
  for v_c in select * from jsonb_array_elements(p_counts) loop
    v_ing := (v_c ->> 'ingredient_id')::uuid;
    v_qty := (v_c ->> 'quantity')::numeric;
    update public.kitchen_purchases set remaining = 0
     where tenant_id = p_tenant and ingredient_id = v_ing and remaining > 0;
    insert into public.kitchen_purchases
      (tenant_id, ingredient_id, quantity, remaining, total_minor, bought_on, kind)
    values (p_tenant, v_ing, v_qty, v_qty, null, p_day, 'conteo');
  end loop;
  return jsonb_build_object('status', 'saved');
end;
$$;

revoke all on function public.count_kitchen_stock(uuid, jsonb, date) from public, anon, authenticated;
grant execute on function public.count_kitchen_stock(uuid, jsonb, date) to service_role;

-- «Agotado» (carta web): compara con la cantidad bruta de la receta.
create or replace function public.kitchen_dish_sold_out(p_tenant uuid, p_dish uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.kitchen_dish_items di
      join public.kitchen_ingredients i
        on i.tenant_id = di.tenant_id and i.id = di.ingredient_id
      join public.kitchen_stock s
        on s.tenant_id = di.tenant_id and s.ingredient_id = di.ingredient_id
     where di.tenant_id = p_tenant and di.dish_id = p_dish
       and s.tracked and s.on_hand < di.quantity * 100 / i.yield_pct);
$$;

-- «Vender»: coste y gasto con la cantidad bruta; sin precio = coste 0.
create or replace function public.sell_kitchen_dish(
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
    select di.ingredient_id, di.quantity, i.name, i.price_minor, i.yield_pct
      from public.kitchen_dish_items di
      join public.kitchen_ingredients i on i.tenant_id = di.tenant_id and i.id = di.ingredient_id
     where di.tenant_id = p_tenant and di.dish_id = p_dish
     order by i.name
  loop
    v_cost := v_cost + v_item.quantity * p_qty * coalesce(v_item.price_minor, 0) * 100 / v_item.yield_pct;
    if exists (select 1 from public.kitchen_purchases
                where tenant_id = p_tenant and ingredient_id = v_item.ingredient_id) then
      v_need := v_item.quantity * p_qty * 100 / v_item.yield_pct;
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

-- «Compré» del resumen: solo compras (no conteos).
create or replace function public.kitchen_period_summary(p_tenant uuid, p_from date, p_to date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sold bigint;
  v_dishes bigint;
  v_cost bigint;
  v_expenses bigint;
  v_bought bigint;
  v_reservations bigint;
  v_month date;
  v_fixed bigint;
  v_prev_sales bigint;
  v_estimate integer;
  v_per_month bigint;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'kitchen_period_summary: only service_role may execute';
  end if;
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'kitchen_period_summary: bad range' using errcode = 'check_violation';
  end if;

  select coalesce(sum(qty::bigint * unit_price_minor), 0),
         coalesce(sum(qty), 0),
         coalesce(sum(ingredients_cost_minor), 0)
    into v_sold, v_dishes, v_cost
    from public.kitchen_sales
   where tenant_id = p_tenant and sold_on between p_from and p_to;

  select coalesce(sum(total_minor), 0) into v_bought
    from public.kitchen_purchases
   where tenant_id = p_tenant and kind = 'compra' and bought_on between p_from and p_to;

  select count(*) into v_reservations
    from public.kitchen_reservations
   where tenant_id = p_tenant and day between p_from and p_to and status <> 'cancelada';

  if p_from = p_to then
    v_month := date_trunc('month', p_from)::date;
    -- D2: gastos del mes; si va vacío, los del mes anterior.
    select coalesce(sum(amount_minor), 0) into v_fixed
      from public.kitchen_expenses
     where tenant_id = p_tenant and spent_on >= v_month and spent_on < v_month + interval '1 month';
    if v_fixed = 0 then
      select coalesce(sum(amount_minor), 0) into v_fixed
        from public.kitchen_expenses
       where tenant_id = p_tenant
         and spent_on >= v_month - interval '1 month' and spent_on < v_month;
    end if;
    -- D3: raciones vendidas el mes anterior; si no hay, la estimación del dueño.
    select coalesce(sum(qty), 0) into v_prev_sales
      from public.kitchen_sales
     where tenant_id = p_tenant
       and sold_on >= v_month - interval '1 month' and sold_on < v_month;
    select monthly_dishes_estimate into v_estimate
      from public.kitchen_settings where tenant_id = p_tenant;
    v_per_month := case when v_prev_sales > 0 then v_prev_sales else v_estimate end;
    v_expenses := case
      when v_per_month is null or v_per_month <= 0 then 0
      else ceil(v_fixed::numeric / v_per_month)::bigint * v_dishes
    end;
  else
    select coalesce(sum(amount_minor), 0) into v_expenses
      from public.kitchen_expenses
     where tenant_id = p_tenant and spent_on between p_from and p_to;
  end if;

  return jsonb_build_object(
    'soldMinor', v_sold,
    'dishesSold', v_dishes,
    'ingredientsCostMinor', v_cost,
    'expensesMinor', v_expenses,
    'boughtMinor', v_bought,
    'earnedMinor', v_sold - v_cost - v_expenses,
    'reservations', v_reservations
  );
end;
$$;
