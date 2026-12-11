-- Panel del dueño (corte 2): catálogo editable desde el panel, fotos y SKU automático.
--
-- Lo que añade esta migración (todo aditivo; no toca migraciones ya aplicadas):
--   1. Columnas nuevas:
--        catalog_items.description   texto libre, null si no hay.
--        catalog_items.category      null o una de 'Ropa', 'Pan', 'Otros' (la lista vive también
--                                    en packages/core/src/categories.ts; si cambia, migración nueva).
--        tenants.publish_started_at  cuándo se lanzó la última publicación de la tienda; la usa
--                                    owner-api para no lanzar dos a la vez (null = ninguna en curso).
--   2. Bucket público catalog-photos (lectura pública; escribe solo owner-api con URL firmada).
--      Tamaño máximo 300 KB por archivo (el navegador reduce la foto a ~200 KB antes de subir).
--   3. Funciones SOLO para service_role (las llama owner-api con la clave de servicio; lanzan
--      '<función>: only service_role may execute' para cualquier otro rol):
--        next_catalog_sku(p_tenant, p_category)   siguiente SKU libre, p. ej. ROPA-003.
--        save_catalog_item(...)                   crea o edita un producto del negocio.
--
-- SKU: '<PREFIJO>-<NNN>' (Ropa → ROPA, Pan → PAN, Otros → OTRO), NNN de tres dígitos desde 001.
-- Se toma el número MÁS ALTO usado con ese prefijo (no la cuenta), así borrar un producto no
-- reutiliza números en la práctica y un SKU escrito a mano se respeta. Ambas funciones bloquean
-- la fila del negocio (for update) mientras calculan; save_catalog_item genera el SKU dentro de
-- la misma transacción que inserta, por eso dos altas simultáneas no se repiten. Llamar solo a
-- next_catalog_sku y guardar después NO reserva el número: el segundo guardado recibe
-- sku_in_use. Por eso owner-api debe dejar el SKU vacío y dejar que save_catalog_item lo genere.
--
-- save_catalog_item (devuelve jsonb {status, sku, updated_at}):
--   p_sku vacío            alta con SKU automático (necesita categoría). Ignora p_expected_updated_at.
--   p_sku + sin esperado   alta con ese SKU; si ya existe → 'sku_in_use' sin tocar nada.
--   p_sku + esperado       edición: bloquea la fila; si no existe → 'not_found'; si updated_at no
--                          coincide con p_expected_updated_at → 'changed' sin tocar nada.
--   El stock de una edición NO se toca salvo que el dueño lo cambie: p_stock nulo lo deja como
--   está (un pedido confirmado pudo bajarlo en medio); p_clear_stock = true lo deja en null
--   (sin control de cantidad). updated_at se compara con precisión de microsegundos: owner-api
--   debe devolver el texto tal cual lo recibió, sin pasarlo por Date.

-- 1. Columnas -----------------------------------------------------------------------------

alter table public.catalog_items
  add column description text null;
alter table public.catalog_items
  add column category text null;
alter table public.catalog_items
  add constraint catalog_items_category_check
  check (category is null or category in ('Ropa', 'Pan', 'Otros'));

alter table public.tenants
  add column publish_started_at timestamptz null;

comment on column public.catalog_items.description is
  'Descripción del producto para la tienda. null si no tiene.';
comment on column public.catalog_items.category is
  'Categoría: Ropa, Pan u Otros. Define el prefijo del SKU automático. null en productos del Sheet.';
comment on column public.tenants.publish_started_at is
  'Cuándo se lanzó la última publicación desde el panel. null = no hay ninguna en curso.';

-- 2. Bucket de fotos ----------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit)
values ('catalog-photos', 'catalog-photos', true, 300 * 1024)
on conflict (id) do update
  set public = true, file_size_limit = 300 * 1024;

-- 3. next_catalog_sku ---------------------------------------------------------------------

create function public.next_catalog_sku(p_tenant uuid, p_category text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_prefix text;
  v_max    integer;
  v_next   integer;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'next_catalog_sku: only service_role may execute';
  end if;

  v_prefix := case p_category
    when 'Ropa' then 'ROPA'
    when 'Pan' then 'PAN'
    when 'Otros' then 'OTRO'
    else null
  end;
  if v_prefix is null then
    raise exception 'next_catalog_sku: unknown category';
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

-- 4. save_catalog_item --------------------------------------------------------------------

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
  p_clear_stock boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sku     text := nullif(btrim(coalesce(p_sku, '')), '');
  v_name    text := nullif(btrim(coalesce(p_name, '')), '');
  v_current timestamptz;
  v_updated timestamptz;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'save_catalog_item: only service_role may execute';
  end if;

  if p_tenant is null or v_name is null or p_price_minor is null or p_price_minor <= 0
     or p_currency is null or p_active is null then
    raise exception 'save_catalog_item: tenant, name, price (> 0), currency and active are required';
  end if;

  -- Alta con SKU automático.
  if v_sku is null then
    v_sku := public.next_catalog_sku(p_tenant, p_category);
    insert into public.catalog_items (
      tenant_id, sku, name, price_minor, currency, category, description, options,
      image_url, active, stock
    ) values (
      p_tenant, v_sku, v_name, p_price_minor, p_currency, p_category,
      nullif(btrim(coalesce(p_description, '')), ''), coalesce(p_options, '{}'::jsonb),
      p_image_url, p_active, p_stock
    ) returning updated_at into v_updated;
    return jsonb_build_object('status', 'saved', 'sku', v_sku, 'updated_at', v_updated);
  end if;

  -- Alta con SKU dado.
  if p_expected_updated_at is null then
    insert into public.catalog_items (
      tenant_id, sku, name, price_minor, currency, category, description, options,
      image_url, active, stock
    ) values (
      p_tenant, v_sku, v_name, p_price_minor, p_currency, p_category,
      nullif(btrim(coalesce(p_description, '')), ''), coalesce(p_options, '{}'::jsonb),
      p_image_url, p_active, p_stock
    )
    on conflict (tenant_id, sku) do nothing
    returning updated_at into v_updated;
    if v_updated is null then
      return jsonb_build_object('status', 'sku_in_use', 'sku', v_sku);
    end if;
    return jsonb_build_object('status', 'saved', 'sku', v_sku, 'updated_at', v_updated);
  end if;

  -- Edición: bloquea la fila y compara updated_at.
  select updated_at into v_current
    from public.catalog_items
    where tenant_id = p_tenant and sku = v_sku
    for update;
  if not found then
    return jsonb_build_object('status', 'not_found', 'sku', v_sku);
  end if;
  if v_current is distinct from p_expected_updated_at then
    return jsonb_build_object('status', 'changed', 'sku', v_sku);
  end if;

  update public.catalog_items set
    name = v_name,
    price_minor = p_price_minor,
    currency = p_currency,
    category = p_category,
    description = nullif(btrim(coalesce(p_description, '')), ''),
    options = coalesce(p_options, '{}'::jsonb),
    image_url = p_image_url,
    active = p_active,
    stock = case when coalesce(p_clear_stock, false) then null else coalesce(p_stock, stock) end,
    updated_at = clock_timestamp()
  where tenant_id = p_tenant and sku = v_sku
  returning updated_at into v_updated;

  return jsonb_build_object('status', 'saved', 'sku', v_sku, 'updated_at', v_updated);
end;
$$;

-- 5. Permisos: solo service_role -----------------------------------------------------------

revoke all on function public.next_catalog_sku(uuid, text) from public;
revoke all on function public.next_catalog_sku(uuid, text) from anon;
revoke all on function public.next_catalog_sku(uuid, text) from authenticated;
grant execute on function public.next_catalog_sku(uuid, text) to service_role;

revoke all on function public.save_catalog_item(
  uuid, text, text, integer, text, text, text, jsonb, text, boolean, integer, timestamptz, boolean
) from public;
revoke all on function public.save_catalog_item(
  uuid, text, text, integer, text, text, text, jsonb, text, boolean, integer, timestamptz, boolean
) from anon;
revoke all on function public.save_catalog_item(
  uuid, text, text, integer, text, text, text, jsonb, text, boolean, integer, timestamptz, boolean
) from authenticated;
grant execute on function public.save_catalog_item(
  uuid, text, text, integer, text, text, text, jsonb, text, boolean, integer, timestamptz, boolean
) to service_role;
