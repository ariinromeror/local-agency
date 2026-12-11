-- B2: categorías libres y varias fotos por producto.
--
-- Lo que cambia (todo aditivo salvo la lista cerrada de categorías, que se afloja):
--   1. La categoría deja de ser una de 'Ropa', 'Pan', 'Otros': es texto libre de 1 a 40 caracteres,
--      sin espacios en los bordes (null sigue valiendo). El prefijo del SKU automático sale de la
--      propia categoría: sus 4 primeras letras o números, en mayúsculas y sin tildes (Ropa → ROPA,
--      Pan → PAN, Otros → OTRO, Café → CAFE); si no queda ninguna, PROD.
--   2. catalog_items.image_urls: lista ordenada de hasta 6 fotos. La primera es la portada.
--      catalog_items.image_url se mantiene = image_urls[1] con un trigger, así todo lo ya
--      desplegado (tienda, vistas, el owner-api viejo) sigue funcionando sin cambios: guardar solo
--      image_url reemplaza la portada; guardar la lista fija la portada.
--   3. save_catalog_item gana p_image_urls (jsonb, al final, con valor por defecto) y devuelve
--      además removed_image_urls: las fotos que el producto dejó de usar y ningún otro producto
--      del negocio usa (owner-api borra esos archivos del bucket). Se recrea la función, pero una
--      llamada vieja con 13 argumentos sigue funcionando (p_image_urls = null → lista de p_image_url).
--   4. delete_catalog_item: borra un producto (o lo oculta si tiene pedidos) y devuelve las fotos
--      que quedan sin uso. Un producto oculto conserva sus fotos.
--   5. catalog_photo_quota_left: cuántas fotos más puede subir un negocio (tope 300 archivos en el
--      bucket catalog-photos).
--   6. panel_store_catalog devuelve también image_urls (última columna).
--   7. El bucket catalog-photos solo acepta image/jpeg (el panel ya sube JPEG reducido).
--   8. panel_changed_at también se anota si solo cambia la lista de fotos (por ejemplo, el orden).
-- Las funciones nuevas o recreadas solo las ejecuta service_role (menos panel_store_catalog, que
-- conserva sus permisos de antes).

-- 1. Categoría libre -----------------------------------------------------------------------

alter table public.catalog_items drop constraint catalog_items_category_check;
alter table public.catalog_items
  add constraint catalog_items_category_check
  check (category is null or (char_length(category) between 1 and 40 and category = btrim(category)));

comment on column public.catalog_items.category is
  'Categoría libre de 1 a 40 caracteres (el panel sugiere Ropa, Calzado, Pan…). Sus 4 primeras letras forman el prefijo del SKU automático. null en productos del Sheet.';

create function public.catalog_sku_prefix(p_category text)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    nullif(
      left(
        regexp_replace(
          translate(upper(coalesce(p_category, '')), 'ÁÀÄÂÉÈËÊÍÌÏÎÓÒÖÔÚÙÜÛÑÇ', 'AAAAEEEEIIIIOOOOUUUUNC'),
          '[^A-Z0-9]', '', 'g'),
        4),
      ''),
    'PROD');
$$;

create or replace function public.next_catalog_sku(p_tenant uuid, p_category text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prefix text := public.catalog_sku_prefix(p_category);
  v_max    integer;
  v_next   integer;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'next_catalog_sku: only service_role may execute';
  end if;

  -- Bloqueo del negocio: dos altas a la vez se turnan y la segunda ya ve la fila de la primera.
  perform 1 from public.tenants where id = p_tenant for update;
  if not found then
    raise exception 'next_catalog_sku: tenant not found';
  end if;

  select coalesce(max(substring(sku from '^' || v_prefix || '-([0-9]{1,9})$')::integer), 0)
    into v_max
    from public.catalog_items
    where tenant_id = p_tenant;

  v_next := v_max + 1;
  return v_prefix || '-' || case when v_next < 1000 then lpad(v_next::text, 3, '0') else v_next::text end;
end;
$$;

-- 2. Lista de fotos ------------------------------------------------------------------------

alter table public.catalog_items
  add column image_urls text[] not null default '{}';
alter table public.catalog_items
  add constraint catalog_items_image_urls_check
  check (cardinality(image_urls) <= 6 and array_position(image_urls, null) is null and '' <> all(image_urls));

comment on column public.catalog_items.image_urls is
  'Fotos del producto, en orden (hasta 6). La primera es la portada y siempre es igual a image_url.';

-- Relleno ANTES de crear el trigger y de reemplazar la función de panel_changed_at: así no marca
-- cambios sin publicar.
update public.catalog_items
set image_urls = array[image_url]
where nullif(btrim(coalesce(image_url, '')), '') is not null;

create function public.catalog_items_sync_cover()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if cardinality(new.image_urls) = 0 and nullif(btrim(coalesce(new.image_url, '')), '') is not null then
      new.image_urls := array[new.image_url];
    end if;
  elsif new.image_urls is distinct from old.image_urls then
    null; -- manda la lista
  elsif new.image_url is distinct from old.image_url then
    if nullif(btrim(coalesce(new.image_url, '')), '') is null then
      new.image_urls := new.image_urls[2:];
    else
      new.image_urls := array[new.image_url] || new.image_urls[2:];
    end if;
  end if;
  new.image_url := new.image_urls[1];
  return new;
end;
$$;

create trigger catalog_items_sync_cover
  before insert or update of image_url, image_urls on public.catalog_items
  for each row
  execute function public.catalog_items_sync_cover();

revoke all on function public.catalog_items_sync_cover() from public, anon, authenticated;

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

-- 3. save_catalog_item con lista de fotos --------------------------------------------------

drop function public.save_catalog_item(
  uuid, text, text, integer, text, text, text, jsonb, text, boolean, integer, timestamptz, boolean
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
  p_image_urls jsonb default null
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

  -- Alta con SKU automático.
  if v_sku is null then
    v_sku := public.next_catalog_sku(p_tenant, v_category);
    insert into public.catalog_items (
      tenant_id, sku, name, price_minor, currency, category, description, options,
      image_urls, active, stock
    ) values (
      p_tenant, v_sku, v_name, p_price_minor, p_currency, v_category,
      nullif(btrim(coalesce(p_description, '')), ''), coalesce(p_options, '{}'::jsonb),
      v_urls, p_active, p_stock
    ) returning updated_at into v_updated;
    return jsonb_build_object('status', 'saved', 'sku', v_sku, 'updated_at', v_updated,
      'removed_image_urls', '[]'::jsonb);
  end if;

  -- Alta con SKU dado.
  if p_expected_updated_at is null then
    insert into public.catalog_items (
      tenant_id, sku, name, price_minor, currency, category, description, options,
      image_urls, active, stock
    ) values (
      p_tenant, v_sku, v_name, p_price_minor, p_currency, v_category,
      nullif(btrim(coalesce(p_description, '')), ''), coalesce(p_options, '{}'::jsonb),
      v_urls, p_active, p_stock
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
  select updated_at, image_urls into v_cur
    from public.catalog_items
    where tenant_id = p_tenant and sku = v_sku
    for update;
  if not found then
    return jsonb_build_object('status', 'not_found', 'sku', v_sku);
  end if;
  if v_cur.updated_at is distinct from p_expected_updated_at then
    return jsonb_build_object('status', 'changed', 'sku', v_sku);
  end if;

  update public.catalog_items set
    name = v_name,
    price_minor = p_price_minor,
    currency = p_currency,
    category = v_category,
    description = nullif(btrim(coalesce(p_description, '')), ''),
    options = coalesce(p_options, '{}'::jsonb),
    image_urls = v_urls,
    active = p_active,
    stock = case when coalesce(p_clear_stock, false) then null else coalesce(p_stock, stock) end,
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

-- 4. delete_catalog_item -------------------------------------------------------------------

create function public.delete_catalog_item(p_tenant uuid, p_sku text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_urls    text[];
  v_removed jsonb;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'delete_catalog_item: only service_role may execute';
  end if;

  select image_urls into v_urls
    from public.catalog_items
    where tenant_id = p_tenant and sku = p_sku
    for update;
  if not found then
    return jsonb_build_object('status', 'not_found', 'removed_image_urls', '[]'::jsonb);
  end if;

  -- Con pedidos no se borra (los pedidos guardan su SKU): se oculta y conserva sus fotos.
  if exists (select 1 from public.order_items where tenant_id = p_tenant and sku = p_sku) then
    update public.catalog_items
      set active = false, updated_at = clock_timestamp()
      where tenant_id = p_tenant and sku = p_sku;
    return jsonb_build_object('status', 'archived', 'removed_image_urls', '[]'::jsonb);
  end if;

  delete from public.catalog_items where tenant_id = p_tenant and sku = p_sku;

  select coalesce(jsonb_agg(u), '[]'::jsonb) into v_removed
    from unnest(v_urls) as u
    where not exists (
      select 1 from public.catalog_items o where o.tenant_id = p_tenant and u = any(o.image_urls));

  return jsonb_build_object('status', 'deleted', 'removed_image_urls', v_removed);
end;
$$;

-- 5. Cupo de fotos -------------------------------------------------------------------------

create function public.catalog_photo_quota_left(p_tenant uuid)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'catalog_photo_quota_left: only service_role may execute';
  end if;

  select count(*)::integer into v_count
    from storage.objects
    where bucket_id = 'catalog-photos' and name like p_tenant::text || '/%';

  return greatest(0, 300 - v_count);
end;
$$;

-- 6. La tienda lee image_urls --------------------------------------------------------------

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
  image_urls text[]
)
language sql
stable
security definer
set search_path = ''
as $$
  select i.sku, i.name, i.description, i.price_minor, i.currency, i.category,
         i.options, i.image_url, i.stock, i.image_urls
  from public.catalog_items as i
  join public.tenants as t on t.id = i.tenant_id
  where i.tenant_id = p_tenant_id
    and t.catalog_source = 'panel'
    and i.active
  order by i.sku;
$$;

comment on function public.panel_store_catalog(uuid) is
  'Productos activos de un negocio con catálogo en el panel, para el build de la tienda (clave pública). No devuelve nada si el negocio sigue en Sheet.';

-- 7. Bucket solo JPEG ----------------------------------------------------------------------

update storage.buckets set allowed_mime_types = array['image/jpeg'] where id = 'catalog-photos';

-- 8. Permisos ------------------------------------------------------------------------------

revoke all on function public.catalog_sku_prefix(text) from public, anon, authenticated;
revoke all on function public.next_catalog_sku(uuid, text) from public, anon, authenticated;
revoke all on function public.catalog_items_mark_panel_changed() from public, anon, authenticated;
revoke all on function public.save_catalog_item(
  uuid, text, text, integer, text, text, text, jsonb, text, boolean, integer, timestamptz, boolean, jsonb
) from public, anon, authenticated;
revoke all on function public.delete_catalog_item(uuid, text) from public, anon, authenticated;
revoke all on function public.catalog_photo_quota_left(uuid) from public, anon, authenticated;
revoke all on function public.panel_store_catalog(uuid) from public;

grant execute on function public.next_catalog_sku(uuid, text) to service_role;
grant execute on function public.save_catalog_item(
  uuid, text, text, integer, text, text, text, jsonb, text, boolean, integer, timestamptz, boolean, jsonb
) to service_role;
grant execute on function public.delete_catalog_item(uuid, text) to service_role;
grant execute on function public.catalog_photo_quota_left(uuid) to service_role;
grant execute on function public.panel_store_catalog(uuid) to anon, authenticated, service_role;
