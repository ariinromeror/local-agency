-- B8 (M6): cantidad por talla.
--
-- Lo que cambia (todo aditivo: el owner-api y el build de la tienda de B2 siguen funcionando):
--   1. catalog_items.option_stock: mapa { "S": 3, "M": 2, "L": 0 } (null = el producto no controla
--      por talla y se usa stock como hasta hoy). Valores enteros de 0 a 1 000 000, al menos una talla.
--   2. Con mapa, stock = suma de las tallas, y lo mantiene la base con un trigger (que también
--      desactiva el producto al llegar a 0, como catalog_items_stock_zero_inactive). Así todo lo que
--      hoy mira stock (el 0 que desactiva, «cambios sin publicar», la lista del panel, el build)
--      sigue funcionando sin conocer tallas.
--   3. save_catalog_item gana p_option_stock y p_clear_option_stock (al final, con valor por
--      defecto: una llamada vieja de 14 argumentos sigue funcionando). Las claves del mapa deben ser
--      exactamente los valores de p_options; si no, devuelve status 'option_stock_mismatch'.
--   4. confirm_order (misma firma): en un producto con mapa suma las líneas por SKU y talla (la talla
--      se empareja por el valor de order_items.options, la tienda manda {"opcion": "M"}) y baja solo
--      esa talla. Cada falta de un producto por talla lleva además "option".
--   5. panel_store_catalog devuelve además sold_out_options (las tallas en 0), nunca las cantidades.
--   6. panel_changed_at se anota también cuando una talla llega a 0 o vuelve a tener cantidad.

-- 1. Columna y funciones de ayuda ----------------------------------------------------------

alter table public.catalog_items add column option_stock jsonb;

create function public.catalog_option_stock_valid(p_option_stock jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_option_stock is null or jsonb_typeof(p_option_stock) <> 'object' then
    return false;
  end if;
  if not exists (select 1 from jsonb_each(p_option_stock)) then
    return false;
  end if;
  return not exists (
    select 1
    from jsonb_each(p_option_stock) as e(k, v)
    where btrim(e.k) = ''
       -- case: el cast solo corre si el texto ya es un entero corto (el orden de un «or» no es fijo).
       or case when jsonb_typeof(e.v) = 'number' and e.v::text ~ '^[0-9]{1,7}$'
               then e.v::text::integer > 1000000
               else true end);
end;
$$;

alter table public.catalog_items
  add constraint catalog_items_option_stock_check
  check (option_stock is null or public.catalog_option_stock_valid(option_stock));

comment on column public.catalog_items.option_stock is
  'Cantidad por talla (u otra opción): {"S":3,"M":2,"L":0}. null = sin control por talla. Con mapa, stock es la suma (trigger catalog_items_option_stock_sync).';

-- Valores de las opciones del producto (todas las claves), recortados, sin vacíos ni repetidos.
create function public.catalog_option_values(p_options jsonb)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_out text[] := '{}';
  v_val text;
begin
  if p_options is null or jsonb_typeof(p_options) <> 'object' then
    return v_out;
  end if;
  for v_val in
    select btrim(a.v)
    from jsonb_each(p_options) as e(k, arr)
    cross join lateral jsonb_array_elements_text(
      case when jsonb_typeof(e.arr) = 'array' then e.arr else '[]'::jsonb end
    ) with ordinality as a(v, n)
    order by e.k, a.n
  loop
    if v_val <> '' and not (v_val = any(v_out)) then
      v_out := v_out || v_val;
    end if;
  end loop;
  return v_out;
end;
$$;

-- true si las claves del mapa son exactamente esos valores (como conjunto, al menos uno).
create function public.catalog_option_stock_matches(p_option_stock jsonb, p_values text[])
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_option_stock is null or jsonb_typeof(p_option_stock) <> 'object'
     or coalesce(cardinality(p_values), 0) = 0 then
    return false;
  end if;
  return (select array_agg(k order by k) from jsonb_object_keys(p_option_stock) as k)
       = (select array_agg(v order by v) from unnest(p_values) as v);
end;
$$;

-- Tallas en 0, ordenadas; null si el producto no controla por talla.
create function public.catalog_sold_out_options(p_option_stock jsonb)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_option_stock is null or jsonb_typeof(p_option_stock) <> 'object' then
    return null;
  end if;
  return array(
    select e.k from jsonb_each(p_option_stock) as e(k, v)
    where e.v = '0'::jsonb
    order by e.k);
end;
$$;

-- La talla de una línea de pedido: el primer valor de sus opciones que es una talla del producto;
-- si ninguno lo es, el primer valor (sale como falta); sin opciones, ''.
create function public.order_line_option(p_options jsonb, p_option_stock jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_opt text;
begin
  if p_options is null or jsonb_typeof(p_options) <> 'object' then
    return '';
  end if;
  if p_option_stock is not null and jsonb_typeof(p_option_stock) = 'object' then
    select btrim(e.v) into v_opt
    from jsonb_each_text(p_options) as e(k, v)
    where p_option_stock ? btrim(e.v)
    order by e.k
    limit 1;
    if v_opt is not null then
      return v_opt;
    end if;
  end if;
  select btrim(e.v) into v_opt
  from jsonb_each_text(p_options) as e(k, v)
  where btrim(coalesce(e.v, '')) <> ''
  order by e.k
  limit 1;
  return coalesce(v_opt, '');
end;
$$;

-- 2. stock = suma de las tallas ---------------------------------------------------------------
-- El nombre ordena antes que catalog_items_stock_zero_inactive (los before triggers corren por
-- orden alfabético), y desactiva él mismo en 0 porque un update que solo toca option_stock no
-- dispara aquel (es «update of stock»). Un mapa inválido se deja pasar: lo rechaza el check.

create function public.catalog_items_option_stock_sync()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.option_stock is not null and public.catalog_option_stock_valid(new.option_stock) then
    select sum(e.v::text::integer)::integer into new.stock
    from jsonb_each(new.option_stock) as e(k, v);
    if new.stock = 0 then
      new.active := false;
    end if;
  end if;
  return new;
end;
$$;

create trigger catalog_items_option_stock_sync
  before insert or update on public.catalog_items
  for each row
  execute function public.catalog_items_option_stock_sync();

-- 3. «Cambios sin publicar» también por talla (parte de la versión de B2) ---------------------

create or replace function public.catalog_items_mark_panel_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid;
begin
  if tg_op = 'DELETE' then
    v_tenant := old.tenant_id;
  else
    v_tenant := new.tenant_id;
  end if;

  if tg_op = 'UPDATE' then
    if old.sku is not distinct from new.sku
      and old.name is not distinct from new.name
      and old.description is not distinct from new.description
      and old.price_minor is not distinct from new.price_minor
      and old.category is not distinct from new.category
      and old.options is not distinct from new.options
      and old.image_url is not distinct from new.image_url
      and old.image_urls is not distinct from new.image_urls
      and old.active is not distinct from new.active
      and coalesce(old.stock = 0, false) is not distinct from coalesce(new.stock = 0, false)
      and coalesce(public.catalog_sold_out_options(old.option_stock), '{}')
          is not distinct from coalesce(public.catalog_sold_out_options(new.option_stock), '{}')
    then
      return null;
    end if;
  end if;

  update public.tenants
  set panel_changed_at = now()
  where id = v_tenant and catalog_source = 'panel';

  return null;
end;
$$;

-- 4. save_catalog_item con cantidad por talla ------------------------------------------------

drop function public.save_catalog_item(
  uuid, text, text, integer, text, text, text, jsonb, text, boolean, integer, timestamptz, boolean, jsonb
);

create function public.save_catalog_item(
  p_tenant uuid,
  p_sku text,
  p_name text,
  p_price_minor integer,
  p_currency text,
  p_category text,
  p_description text,
  p_options jsonb,
  p_image_url text,
  p_active boolean,
  p_stock integer,
  p_expected_updated_at timestamptz,
  p_clear_stock boolean default false,
  p_image_urls jsonb default null,
  p_option_stock jsonb default null,
  p_clear_option_stock boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sku      text := nullif(btrim(coalesce(p_sku, '')), '');
  v_name     text := nullif(btrim(coalesce(p_name, '')), '');
  v_category text := nullif(btrim(regexp_replace(coalesce(p_category, ''), '\s+', ' ', 'g')), '');
  v_options  jsonb := coalesce(p_options, '{}'::jsonb);
  v_values   text[];
  v_has_map  boolean := p_option_stock is not null and jsonb_typeof(p_option_stock) <> 'null';
  v_clear    boolean := coalesce(p_clear_option_stock, false);
  v_map      jsonb;
  v_urls     text[] := '{}';
  v_url      text;
  v_cur      record;
  v_updated  timestamptz;
  v_removed  jsonb;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'save_catalog_item: only service_role may execute';
  end if;

  if p_tenant is null or v_name is null or p_price_minor is null or p_price_minor <= 0
     or p_currency is null or p_active is null then
    raise exception 'save_catalog_item: tenant, name, price (> 0), currency and active are required';
  end if;

  if char_length(coalesce(v_category, '')) > 40 then
    raise exception 'save_catalog_item: category too long';
  end if;

  -- Cantidad por talla: el mapa que llega debe tener por claves exactamente las opciones.
  v_values := public.catalog_option_values(v_options);
  if v_has_map then
    v_clear := false;
    if not public.catalog_option_stock_matches(p_option_stock, v_values) then
      return jsonb_build_object('status', 'option_stock_mismatch', 'sku', v_sku);
    end if;
  elsif v_clear and p_stock is null and not coalesce(p_clear_stock, false) then
    raise exception 'save_catalog_item: clearing option stock needs a stock';
  end if;

  -- Fotos: la lista (si viene) o, como antes, la foto única; sin vacíos ni repetidos, en orden.
  if p_image_urls is null or jsonb_typeof(p_image_urls) = 'null' then
    if nullif(btrim(coalesce(p_image_url, '')), '') is not null then
      v_urls := array[btrim(p_image_url)];
    end if;
  else
    if jsonb_typeof(p_image_urls) <> 'array' then
      raise exception 'save_catalog_item: image urls must be a list';
    end if;
    for v_url in select jsonb_array_elements_text(p_image_urls) loop
      v_url := nullif(btrim(v_url), '');
      if v_url is not null and not (v_url = any(v_urls)) then
        v_urls := v_urls || v_url;
      end if;
    end loop;
  end if;
  if cardinality(v_urls) > 6 then
    raise exception 'save_catalog_item: at most 6 photos';
  end if;

  -- Alta con SKU automático (con mapa, stock lo pone el trigger).
  if v_sku is null then
    v_sku := public.next_catalog_sku(p_tenant, v_category);
    insert into public.catalog_items (
      tenant_id, sku, name, price_minor, currency, category, description, options,
      image_urls, active, stock, option_stock
    ) values (
      p_tenant, v_sku, v_name, p_price_minor, p_currency, v_category,
      nullif(btrim(coalesce(p_description, '')), ''), v_options,
      v_urls, p_active, p_stock, case when v_has_map then p_option_stock end
    ) returning updated_at into v_updated;
    return jsonb_build_object('status', 'saved', 'sku', v_sku, 'updated_at', v_updated,
      'removed_image_urls', '[]'::jsonb);
  end if;

  -- Alta con SKU dado.
  if p_expected_updated_at is null then
    insert into public.catalog_items (
      tenant_id, sku, name, price_minor, currency, category, description, options,
      image_urls, active, stock, option_stock
    ) values (
      p_tenant, v_sku, v_name, p_price_minor, p_currency, v_category,
      nullif(btrim(coalesce(p_description, '')), ''), v_options,
      v_urls, p_active, p_stock, case when v_has_map then p_option_stock end
    )
    on conflict (tenant_id, sku) do nothing
    returning updated_at into v_updated;
    if v_updated is null then
      return jsonb_build_object('status', 'sku_in_use', 'sku', v_sku);
    end if;
    return jsonb_build_object('status', 'saved', 'sku', v_sku, 'updated_at', v_updated,
      'removed_image_urls', '[]'::jsonb);
  end if;

  -- Edición: bloquea la fila y compara updated_at.
  select updated_at, image_urls, option_stock into v_cur
    from public.catalog_items
    where tenant_id = p_tenant and sku = v_sku
    for update;
  if not found then
    return jsonb_build_object('status', 'not_found', 'sku', v_sku);
  end if;
  if v_cur.updated_at is distinct from p_expected_updated_at then
    return jsonb_build_object('status', 'changed', 'sku', v_sku);
  end if;

  -- Sin mapa nuevo ni «volver a cantidad única», se conserva el de antes, que debe seguir
  -- coincidiendo con las opciones (si el dueño cambió las tallas, el panel manda el mapa completo).
  v_map := case when v_has_map then p_option_stock when v_clear then null else v_cur.option_stock end;
  if v_map is not null and not public.catalog_option_stock_matches(v_map, v_values) then
    return jsonb_build_object('status', 'option_stock_mismatch', 'sku', v_sku);
  end if;

  update public.catalog_items set
    name = v_name,
    price_minor = p_price_minor,
    currency = p_currency,
    category = v_category,
    description = nullif(btrim(coalesce(p_description, '')), ''),
    options = v_options,
    image_urls = v_urls,
    active = p_active,
    option_stock = v_map,
    -- Con mapa, el trigger pone la suma; sin él, como antes.
    stock = case
      when v_map is not null then stock
      when coalesce(p_clear_stock, false) then null
      else coalesce(p_stock, stock)
    end,
    updated_at = clock_timestamp()
  where tenant_id = p_tenant and sku = v_sku
  returning updated_at into v_updated;

  -- Fotos que ya no usa este producto y ningún otro del negocio usa.
  select coalesce(jsonb_agg(u), '[]'::jsonb) into v_removed
    from unnest(v_cur.image_urls) as u
    where not (u = any(v_urls))
      and not exists (
        select 1 from public.catalog_items o
        where o.tenant_id = p_tenant and o.sku <> v_sku and u = any(o.image_urls));

  return jsonb_build_object('status', 'saved', 'sku', v_sku, 'updated_at', v_updated,
    'removed_image_urls', v_removed);
end;
$$;

-- 5. confirm_order por talla (misma firma; los permisos se conservan) -------------------------

create or replace function public.confirm_order(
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
  v_line record;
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
  -- orden de id (evita bloqueos cruzados entre dos confirmaciones). Un producto por talla tiene
  -- stock (la suma), así que también entra.
  perform 1
  from public.catalog_items as ci
  where ci.tenant_id = p_tenant
    and ci.stock is not null
    and ci.sku in (select oi.sku from public.order_items as oi where oi.order_id = v_order_id)
  order by ci.id
  for update;

  -- Lo que faltaría: por SKU (cantidad total) o por SKU y talla (producto con mapa). Una talla
  -- que el producto no tiene cuenta como 0.
  select coalesce(
    jsonb_agg(
      case when s.opt is null then
        jsonb_build_object('sku', s.sku, 'name', ci.name, 'qty', s.qty, 'stock', ci.stock)
      else
        jsonb_build_object('sku', s.sku, 'name', ci.name, 'qty', s.qty,
          'stock', coalesce((ci.option_stock ->> s.opt)::integer, 0), 'option', s.opt)
      end
      order by s.sku, s.opt
    ),
    '[]'::jsonb
  )
  into v_short
  from (
    select oi.sku,
           case when c.option_stock is null then null
                else public.order_line_option(oi.options, c.option_stock) end as opt,
           sum(oi.qty) as qty
    from public.order_items as oi
    join public.catalog_items as c
      on c.tenant_id = p_tenant and c.sku = oi.sku and c.stock is not null
    where oi.order_id = v_order_id
    group by 1, 2
  ) as s
  join public.catalog_items as ci
    on ci.tenant_id = p_tenant and ci.sku = s.sku and ci.stock is not null
  where (s.opt is null and s.qty > ci.stock)
     or (s.opt is not null and s.qty > coalesce((ci.option_stock ->> s.opt)::integer, 0));

  if jsonb_array_length(v_short) > 0 and coalesce(p_force, false) is not true then
    return jsonb_build_object('status', 'short', 'short', v_short);
  end if;

  -- Cantidad total, como antes.
  update public.catalog_items as ci
  set stock = greatest(ci.stock - s.qty, 0)
  from (
    select oi.sku, sum(oi.qty) as qty
    from public.order_items as oi
    where oi.order_id = v_order_id
    group by oi.sku
  ) as s
  where ci.tenant_id = p_tenant and ci.sku = s.sku and ci.stock is not null
    and ci.option_stock is null;

  -- Por talla: baja solo la talla pedida (una que no existe no se crea); el trigger recalcula stock.
  for v_line in
    select oi.sku, public.order_line_option(oi.options, c.option_stock) as opt, sum(oi.qty) as qty
    from public.order_items as oi
    join public.catalog_items as c
      on c.tenant_id = p_tenant and c.sku = oi.sku and c.option_stock is not null
    where oi.order_id = v_order_id
    group by 1, 2
  loop
    update public.catalog_items
    set option_stock = jsonb_set(option_stock, array[v_line.opt],
      to_jsonb(greatest((option_stock ->> v_line.opt)::integer - v_line.qty, 0)))
    where tenant_id = p_tenant and sku = v_line.sku and option_stock ? v_line.opt;
  end loop;

  update public.orders
  set status = 'confirmado', confirmed_at = now()
  where id = v_order_id;

  return jsonb_build_object('status', 'confirmed', 'short', v_short);
end;
$$;

-- 6. La tienda ve qué tallas están agotadas --------------------------------------------------

drop function public.panel_store_catalog(uuid);

create function public.panel_store_catalog(p_tenant_id uuid)
returns table (
  sku text,
  name text,
  description text,
  price_minor integer,
  currency text,
  category text,
  options jsonb,
  image_url text,
  stock integer,
  image_urls text[],
  sold_out_options text[]
)
language sql
stable
security definer
set search_path = ''
as $$
  select i.sku, i.name, i.description, i.price_minor, i.currency, i.category,
         i.options, i.image_url, i.stock, i.image_urls,
         public.catalog_sold_out_options(i.option_stock)
  from public.catalog_items as i
  join public.tenants as t on t.id = i.tenant_id
  where i.tenant_id = p_tenant_id
    and t.catalog_source = 'panel'
    and i.active
  order by i.sku;
$$;

comment on function public.panel_store_catalog(uuid) is
  'Productos activos de un negocio con catálogo en el panel, para el build de la tienda (clave pública). sold_out_options: tallas en 0 (null sin control por talla); nunca las cantidades. No devuelve nada si el negocio sigue en Sheet.';

-- 7. Permisos ------------------------------------------------------------------------------
-- Las ayudas las usa el check y el trigger, que corren como quien escribe (service_role).

revoke all on function public.catalog_option_stock_valid(jsonb) from public, anon, authenticated;
revoke all on function public.catalog_option_values(jsonb) from public, anon, authenticated;
revoke all on function public.catalog_option_stock_matches(jsonb, text[]) from public, anon, authenticated;
revoke all on function public.catalog_sold_out_options(jsonb) from public, anon, authenticated;
revoke all on function public.order_line_option(jsonb, jsonb) from public, anon, authenticated;
revoke all on function public.catalog_items_option_stock_sync() from public, anon, authenticated;
revoke all on function public.catalog_items_mark_panel_changed() from public, anon, authenticated;
revoke all on function public.save_catalog_item(
  uuid, text, text, integer, text, text, text, jsonb, text, boolean, integer, timestamptz, boolean, jsonb, jsonb, boolean
) from public, anon, authenticated;
revoke all on function public.panel_store_catalog(uuid) from public;

grant execute on function public.catalog_option_stock_valid(jsonb) to service_role;
grant execute on function public.save_catalog_item(
  uuid, text, text, integer, text, text, text, jsonb, text, boolean, integer, timestamptz, boolean, jsonb, jsonb, boolean
) to service_role;
grant execute on function public.panel_store_catalog(uuid) to anon, authenticated, service_role;
