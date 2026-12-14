-- =============================================================================
-- Mi Cocina (rubro Restaurante), paso 1: tablas de ingredientes, platos, líneas de plato y gastos.
-- Quién escribe: solo owner-api con service_role. Quién lee: miembros del negocio (RLS).
-- Dinero: enteros en céntimos (como catalog_items.price_minor); la moneda es la del negocio.
-- Diseño: docs/superpowers/specs/2026-12-13-mi-cocina-design.md
-- =============================================================================

create table public.kitchen_ingredients (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  unit text not null check (unit in ('kg', 'l', 'ud')),
  price_minor integer not null check (price_minor >= 0 and price_minor <= 100000000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint kitchen_ingredients_tenant_id_id_unique unique (tenant_id, id)
);

create unique index kitchen_ingredients_tenant_name_idx
  on public.kitchen_ingredients (tenant_id, lower(btrim(name)));

create table public.kitchen_dishes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  sale_price_minor integer not null check (sale_price_minor >= 0 and sale_price_minor <= 100000000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint kitchen_dishes_tenant_id_id_unique unique (tenant_id, id)
);

create unique index kitchen_dishes_tenant_name_idx
  on public.kitchen_dishes (tenant_id, lower(btrim(name)));

-- Líneas de un plato. La clave compuesta con tenant_id impide mezclar negocios.
create table public.kitchen_dish_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  dish_id uuid not null,
  ingredient_id uuid not null,
  quantity numeric(12, 3) not null check (quantity > 0 and quantity <= 100000),
  created_at timestamptz not null default now(),
  constraint kitchen_dish_items_dish_fk
    foreign key (tenant_id, dish_id)
    references public.kitchen_dishes (tenant_id, id) on delete cascade,
  constraint kitchen_dish_items_ingredient_fk
    foreign key (tenant_id, ingredient_id)
    references public.kitchen_ingredients (tenant_id, id) on delete restrict,
  constraint kitchen_dish_items_dish_ingredient_unique unique (dish_id, ingredient_id)
);

create index kitchen_dish_items_tenant_dish_idx on public.kitchen_dish_items (tenant_id, dish_id);
create index kitchen_dish_items_tenant_ingredient_idx on public.kitchen_dish_items (tenant_id, ingredient_id);

create table public.kitchen_expenses (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  kind text not null check (kind in ('luz', 'agua', 'gas', 'nominas', 'otros')),
  amount_minor integer not null check (amount_minor > 0 and amount_minor <= 1000000000),
  spent_on date not null,
  note text check (note is null or length(note) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index kitchen_expenses_tenant_day_idx on public.kitchen_expenses (tenant_id, spent_on desc);

alter table public.kitchen_ingredients enable row level security;
alter table public.kitchen_dishes enable row level security;
alter table public.kitchen_dish_items enable row level security;
alter table public.kitchen_expenses enable row level security;

create policy kitchen_ingredients_select_member on public.kitchen_ingredients
  for select to authenticated using (public.is_tenant_member(tenant_id));
create policy kitchen_dishes_select_member on public.kitchen_dishes
  for select to authenticated using (public.is_tenant_member(tenant_id));
create policy kitchen_dish_items_select_member on public.kitchen_dish_items
  for select to authenticated using (public.is_tenant_member(tenant_id));
create policy kitchen_expenses_select_member on public.kitchen_expenses
  for select to authenticated using (public.is_tenant_member(tenant_id));

-- Los privilegios por defecto ya nacen cerrados; solo se concede lectura (filtrada por RLS).
grant select on public.kitchen_ingredients, public.kitchen_dishes,
  public.kitchen_dish_items, public.kitchen_expenses to authenticated;

comment on table public.kitchen_ingredients is 'Mi Cocina: ingredientes con precio por unidad (kg, l, ud).';
comment on table public.kitchen_dishes is 'Mi Cocina: platos con precio de venta. El coste se calcula con sus líneas.';
comment on table public.kitchen_dish_items is 'Mi Cocina: cantidad de cada ingrediente en un plato (en la unidad del ingrediente).';
comment on table public.kitchen_expenses is 'Mi Cocina: gastos del negocio por tipo y fecha.';

-- -----------------------------------------------------------------------------
-- Paso 2: funciones para owner-api (solo service_role).
-- -----------------------------------------------------------------------------

-- Crea (p_id null) o edita un plato y REEMPLAZA todas sus líneas, en una sola transacción.
-- p_items: [{"ingredient_id": uuid, "quantity": number}]. La API ya valida forma y límites;
-- aquí se comprueba lo que solo la base sabe (que el plato y los ingredientes son de este negocio).
create function public.save_kitchen_dish(
  p_tenant uuid,
  p_id uuid,
  p_name text,
  p_sale_price_minor integer,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id      uuid;
  v_updated timestamptz;
  v_wanted  integer;
  v_found   integer;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'save_kitchen_dish: only service_role may execute';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' then
    raise exception 'save_kitchen_dish: items must be an array';
  end if;

  select count(distinct (e ->> 'ingredient_id')::uuid) into v_wanted
    from jsonb_array_elements(p_items) as e;
  select count(*) into v_found
    from public.kitchen_ingredients i
    where i.tenant_id = p_tenant
      and i.id in (select (e ->> 'ingredient_id')::uuid from jsonb_array_elements(p_items) as e);
  if v_found <> v_wanted then
    return jsonb_build_object('status', 'ingredient_not_found');
  end if;

  begin
    if p_id is null then
      insert into public.kitchen_dishes (tenant_id, name, sale_price_minor)
        values (p_tenant, btrim(p_name), p_sale_price_minor)
        returning id, updated_at into v_id, v_updated;
    else
      update public.kitchen_dishes
        set name = btrim(p_name), sale_price_minor = p_sale_price_minor, updated_at = clock_timestamp()
        where tenant_id = p_tenant and id = p_id
        returning id, updated_at into v_id, v_updated;
      if v_id is null then
        return jsonb_build_object('status', 'not_found');
      end if;
      delete from public.kitchen_dish_items where tenant_id = p_tenant and dish_id = v_id;
    end if;
  exception when unique_violation then
    return jsonb_build_object('status', 'name_in_use');
  end;

  insert into public.kitchen_dish_items (tenant_id, dish_id, ingredient_id, quantity)
    select p_tenant, v_id, (e ->> 'ingredient_id')::uuid, (e ->> 'quantity')::numeric
    from jsonb_array_elements(p_items) as e;

  return jsonb_build_object('status', 'saved', 'id', v_id, 'updated_at', v_updated);
end;
$$;
revoke all on function public.save_kitchen_dish(uuid, uuid, text, integer, jsonb) from public, anon, authenticated;
grant execute on function public.save_kitchen_dish(uuid, uuid, text, integer, jsonb) to service_role;

-- Borra un ingrediente del negocio. Si algún plato lo usa no lo borra y dice cuáles.
create function public.delete_kitchen_ingredient(p_tenant uuid, p_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dishes jsonb;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'delete_kitchen_ingredient: only service_role may execute';
  end if;

  perform 1 from public.kitchen_ingredients
    where tenant_id = p_tenant and id = p_id
    for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  select coalesce(jsonb_agg(d.name order by lower(d.name)), '[]'::jsonb) into v_dishes
    from public.kitchen_dishes d
    where d.tenant_id = p_tenant
      and exists (
        select 1 from public.kitchen_dish_items it
        where it.tenant_id = p_tenant and it.dish_id = d.id and it.ingredient_id = p_id);
  if jsonb_array_length(v_dishes) > 0 then
    return jsonb_build_object('status', 'in_use', 'dishes', v_dishes);
  end if;

  delete from public.kitchen_ingredients where tenant_id = p_tenant and id = p_id;
  return jsonb_build_object('status', 'deleted');
end;
$$;
revoke all on function public.delete_kitchen_ingredient(uuid, uuid) from public, anon, authenticated;
grant execute on function public.delete_kitchen_ingredient(uuid, uuid) to service_role;
