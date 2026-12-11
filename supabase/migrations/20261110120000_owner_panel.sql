-- Panel del dueño (corte 1): stock, confirmar pedidos, nombre en cada línea y acceso del dueño.
--
-- Lo que añade esta migración (todo aditivo; no toca migraciones ya aplicadas):
--   1. Columnas nuevas:
--        catalog_items.stock      integer null, >= 0. null = sin control de cantidad.
--        orders.confirmed_at      cuándo el dueño confirmó el pedido.
--        order_items.name         nombre del producto en el momento del pedido (para mostrarlo
--                                 aunque el catálogo cambie o la fila ya no exista).
--        tenants.catalog_source   'sheet' (Google Sheet, por defecto) o 'panel' (el dueño edita
--                                 el catálogo en el panel).
--   2. Trigger catalog_items_stock_zero_inactive: si el stock llega a 0 el producto pasa a
--      inactivo (active = false). Nunca lo reactiva: eso lo decide el dueño o el Sheet.
--   3. create_order: mismo contrato y misma firma; ahora guarda el nombre de cada línea
--      (nullif(btrim(i ->> 'name'), '')). Un create or replace conserva los permisos.
--   4. Funciones SOLO para service_role (las llama el Worker del panel con la clave de servicio;
--      lanzan '<función>: only service_role may execute' para cualquier otro rol):
--        owner_memberships(p_user)                    negocios de un usuario, en jsonb.
--        confirm_order(p_tenant, p_order_code, p_force) confirma un pedido y descuenta stock.
--        link_tenant_owner(p_tenant, p_email)         enlaza un usuario existente como dueño.
--        tenant_owner_email(p_tenant)                 correo del dueño más antiguo.
--
-- confirm_order, concurrencia: el orden de bloqueos es SIEMPRE pedido (for update) y luego las
-- filas de catalog_items de ese negocio con esos SKU, ordenadas por id (for update). Dos
-- pedidos que compiten por la última pieza se serializan: el primero descuenta, el segundo ve
-- el stock ya descontado (cada sentencia posterior al bloqueo lee datos frescos). Confirmar
-- dos veces el mismo pedido es idempotente (already_confirmed, sin tocar nada). Las cantidades
-- se SUMAN por SKU. Un SKU sin fila en catalog_items, o con stock null, no controla cantidad.
-- Sin p_force, si falta stock devuelve 'short' sin tocar nada; con p_force descuenta hasta 0
-- (greatest(stock - qty, 0)) y devuelve 'confirmed' con el detalle de lo que faltó.
--
-- No se crea ninguna política RLS de escritura para authenticated: las escrituras del panel
-- pasan por estas funciones (service_role). Ver supabase/tests/owner_panel.sql.

-- 1. Columnas -----------------------------------------------------------------------------

alter table public.catalog_items
  add column stock integer null;
alter table public.catalog_items
  add constraint catalog_items_stock_check check (stock is null or stock >= 0);

alter table public.orders
  add column confirmed_at timestamptz null;

alter table public.order_items
  add column name text null;

alter table public.tenants
  add column catalog_source text not null default 'sheet';
alter table public.tenants
  add constraint tenants_catalog_source_check check (catalog_source in ('sheet', 'panel'));

comment on column public.catalog_items.stock is
  'Unidades disponibles. null = sin control de cantidad. Al llegar a 0 el producto pasa a inactivo.';
comment on column public.orders.confirmed_at is
  'Momento en que el dueño confirmó el pedido (confirm_order). null mientras esté recibido.';
comment on column public.order_items.name is
  'Nombre del producto al hacer el pedido (puede ser null en pedidos anteriores).';
comment on column public.tenants.catalog_source is
  'Quién manda en el catálogo: sheet (Google Sheet) o panel (el dueño lo edita en el panel).';

-- 2. Trigger de stock ---------------------------------------------------------------------

create function public.catalog_items_stock_zero_inactive()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.stock = 0 then
    new.active := false;
  end if;
  return new;
end;
$$;

create trigger catalog_items_stock_zero_inactive
  before insert or update of stock on public.catalog_items
  for each row
  execute function public.catalog_items_stock_zero_inactive();

-- 3. create_order: guarda el nombre de cada línea (misma firma) --------------------------------
--
-- p_items: [{"sku": text, "qty": int, "unit_price_minor": int, "name": text?, "options": {...}?}, ...]
-- Devuelve 'inserted' o 'duplicate'.

create or replace function public.create_order(
  p_tenant_id uuid,
  p_order_code text,
  p_customer_wa_id text,
  p_buyer_name text,
  p_fulfillment_method text,
  p_delivery_address text,
  p_subtotal_minor integer,
  p_source text,
  p_items jsonb
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ent jsonb;
  v_sum bigint;
  v_id uuid;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'create_order: only service_role may execute';
  end if;

  if p_tenant_id is null or p_order_code is null or p_customer_wa_id is null
     or p_buyer_name is null or p_fulfillment_method is null
     or p_subtotal_minor is null or p_source is null or p_items is null then
    raise exception 'create_order: tenant_id, order_code, customer_wa_id, buyer_name, fulfillment_method, subtotal_minor, source and items are required';
  end if;

  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'create_order: items must be a non-empty array';
  end if;

  v_ent := public.tenant_entitlements(p_tenant_id);
  if v_ent is null then
    raise exception 'create_order: tenant not found';
  end if;
  if coalesce((v_ent ->> 'messaging_enabled')::boolean, false) is not true then
    raise exception 'create_order: tenant not enabled';
  end if;

  select coalesce(sum((i ->> 'qty')::integer * (i ->> 'unit_price_minor')::integer), 0)
  into v_sum
  from jsonb_array_elements(p_items) as i;
  if v_sum <> p_subtotal_minor then
    raise exception 'create_order: subtotal_minor does not match the items';
  end if;

  insert into public.orders (
    tenant_id, order_code, customer_wa_id, subtotal_minor, source,
    buyer_name, fulfillment_method, delivery_address
  ) values (
    p_tenant_id, p_order_code, p_customer_wa_id, p_subtotal_minor, p_source,
    p_buyer_name, p_fulfillment_method, p_delivery_address
  )
  on conflict (tenant_id, order_code) do nothing
  returning id into v_id;

  if v_id is null then
    return 'duplicate';
  end if;

  insert into public.order_items (tenant_id, order_id, sku, qty, options, unit_price_minor, name)
  select
    p_tenant_id,
    v_id,
    i ->> 'sku',
    (i ->> 'qty')::integer,
    coalesce(i -> 'options', '{}'::jsonb),
    (i ->> 'unit_price_minor')::integer,
    nullif(btrim(i ->> 'name'), '')
  from jsonb_array_elements(p_items) as i;

  return 'inserted';
end;
$$;

-- 4a. owner_memberships -------------------------------------------------------------------
-- Una fila jsonb por negocio del usuario: { tenant_id, name, slug, currency, entitlements }.
-- currency sale de countries (por country_code); entitlements = tenant_entitlements(id).

create function public.owner_memberships(p_user uuid)
returns setof jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'owner_memberships: only service_role may execute';
  end if;

  return query
  select jsonb_build_object(
    'tenant_id', t.id,
    'name', t.name,
    'slug', t.slug,
    'currency', c.currency,
    'entitlements', public.tenant_entitlements(t.id)
  )
  from public.tenant_members as m
  join public.tenants as t on t.id = m.tenant_id
  left join public.countries as c on c.code = t.country_code
  where m.user_id = p_user
  order by t.created_at, t.id;
end;
$$;

-- 4b. confirm_order -----------------------------------------------------------------------
-- Devuelve { "status": "confirmed" | "already_confirmed" | "short" | "not_found",
--            "short": [ { "sku", "name", "qty", "stock" }, ... ] }
-- "short" siempre es un arreglo ([] cuando no falta nada o no aplica). Con status 'confirmed'
-- solo viene lleno si se forzó (p_force) y faltaba stock. "name" es el del catálogo.

create function public.confirm_order(
  p_tenant uuid,
  p_order_code text,
  p_force boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ent jsonb;
  v_order_id uuid;
  v_status public.order_status;
  v_short jsonb;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'confirm_order: only service_role may execute';
  end if;

  if p_tenant is null or p_order_code is null then
    raise exception 'confirm_order: tenant and order_code are required';
  end if;

  v_ent := public.tenant_entitlements(p_tenant);
  if v_ent is null then
    raise exception 'confirm_order: tenant not found';
  end if;
  if coalesce((v_ent ->> 'messaging_enabled')::boolean, false) is not true then
    raise exception 'confirm_order: tenant not enabled';
  end if;

  -- Bloqueo 1: el pedido. Un pedido de otro negocio no se ve (not_found, sin tocarlo).
  select o.id, o.status
  into v_order_id, v_status
  from public.orders as o
  where o.tenant_id = p_tenant and o.order_code = p_order_code
  for update;

  if v_order_id is null then
    return jsonb_build_object('status', 'not_found', 'short', '[]'::jsonb);
  end if;

  if v_status is distinct from 'recibido' then
    return jsonb_build_object('status', 'already_confirmed', 'short', '[]'::jsonb);
  end if;

  -- Bloqueo 2: las filas de catálogo con stock controlado de los SKU del pedido, siempre en
  -- orden de id (evita bloqueos cruzados entre dos confirmaciones). Las sentencias siguientes
  -- ya leen el stock actualizado por quien tuviera el bloqueo antes.
  perform 1
  from public.catalog_items as ci
  where ci.tenant_id = p_tenant
    and ci.stock is not null
    and ci.sku in (select oi.sku from public.order_items as oi where oi.order_id = v_order_id)
  order by ci.id
  for update;

  -- Lo que faltaría: cantidad sumada por SKU contra el stock vigente.
  select coalesce(
    jsonb_agg(
      jsonb_build_object('sku', s.sku, 'name', ci.name, 'qty', s.qty, 'stock', ci.stock)
      order by s.sku
    ),
    '[]'::jsonb
  )
  into v_short
  from (
    select oi.sku, sum(oi.qty) as qty
    from public.order_items as oi
    where oi.order_id = v_order_id
    group by oi.sku
  ) as s
  join public.catalog_items as ci
    on ci.tenant_id = p_tenant and ci.sku = s.sku and ci.stock is not null
  where s.qty > ci.stock;

  if jsonb_array_length(v_short) > 0 and coalesce(p_force, false) is not true then
    return jsonb_build_object('status', 'short', 'short', v_short);
  end if;

  update public.catalog_items as ci
  set stock = greatest(ci.stock - s.qty, 0)
  from (
    select oi.sku, sum(oi.qty) as qty
    from public.order_items as oi
    where oi.order_id = v_order_id
    group by oi.sku
  ) as s
  where ci.tenant_id = p_tenant and ci.sku = s.sku and ci.stock is not null;

  update public.orders
  set status = 'confirmado', confirmed_at = now()
  where id = v_order_id;

  return jsonb_build_object('status', 'confirmed', 'short', v_short);
end;
$$;

-- 4c. link_tenant_owner -------------------------------------------------------------------
-- Enlaza un usuario YA existente en auth.users (por correo, sin distinguir mayúsculas ni
-- espacios) como dueño del negocio. Devuelve 'linked' o 'already_linked'. Un usuario solo puede
-- pertenecer a un negocio. El bloqueo de aviso (advisory) evita que dos llamadas a la vez enlacen
-- al mismo usuario a dos negocios.

create function public.link_tenant_owner(p_tenant uuid, p_email text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_email text := lower(btrim(p_email));
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'link_tenant_owner: only service_role may execute';
  end if;

  if p_tenant is null or v_email is null or v_email = '' then
    raise exception 'link_tenant_owner: tenant and email are required';
  end if;

  if not exists (select 1 from public.tenants as t where t.id = p_tenant) then
    raise exception 'link_tenant_owner: tenant not found';
  end if;

  select u.id
  into v_user
  from auth.users as u
  where lower(btrim(u.email)) = v_email
  order by u.created_at, u.id
  limit 1;

  if v_user is null then
    raise exception 'link_tenant_owner: user not found';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('link_tenant_owner:' || v_user::text, 0));

  if exists (
    select 1 from public.tenant_members as m
    where m.user_id = v_user and m.tenant_id <> p_tenant
  ) then
    raise exception 'link_tenant_owner: email in use';
  end if;

  if exists (
    select 1 from public.tenant_members as m
    where m.user_id = v_user and m.tenant_id = p_tenant
  ) then
    return 'already_linked';
  end if;

  insert into public.tenant_members (tenant_id, user_id, role)
  values (p_tenant, v_user, 'owner');

  return 'linked';
end;
$$;

-- 4d. tenant_owner_email ------------------------------------------------------------------
-- Correo del miembro con rol owner más antiguo del negocio, o null si no tiene.

create function public.tenant_owner_email(p_tenant uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'tenant_owner_email: only service_role may execute';
  end if;

  select u.email::text
  into v_email
  from public.tenant_members as m
  join auth.users as u on u.id = m.user_id
  where m.tenant_id = p_tenant and m.role = 'owner'
  order by m.created_at, m.id
  limit 1;

  return v_email;
end;
$$;

-- Permisos: solo service_role (como create_order). Nadie más puede ejecutarlas.

revoke all on function public.owner_memberships(uuid) from public;
revoke all on function public.owner_memberships(uuid) from anon;
revoke all on function public.owner_memberships(uuid) from authenticated;
grant execute on function public.owner_memberships(uuid) to service_role;

revoke all on function public.confirm_order(uuid, text, boolean) from public;
revoke all on function public.confirm_order(uuid, text, boolean) from anon;
revoke all on function public.confirm_order(uuid, text, boolean) from authenticated;
grant execute on function public.confirm_order(uuid, text, boolean) to service_role;

revoke all on function public.link_tenant_owner(uuid, text) from public;
revoke all on function public.link_tenant_owner(uuid, text) from anon;
revoke all on function public.link_tenant_owner(uuid, text) from authenticated;
grant execute on function public.link_tenant_owner(uuid, text) to service_role;

revoke all on function public.tenant_owner_email(uuid) from public;
revoke all on function public.tenant_owner_email(uuid) from anon;
revoke all on function public.tenant_owner_email(uuid) from authenticated;
grant execute on function public.tenant_owner_email(uuid) to service_role;
