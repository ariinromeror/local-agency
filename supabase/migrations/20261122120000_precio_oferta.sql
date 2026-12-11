-- Precio de oferta (Boutique para ropa, Task 3).
--
-- Lo que cambia (aditivo: lo que ya existe sigue funcionando sin tocarlo):
--   1. catalog_items.sale_price_minor: precio de oferta en centavos; null = sin oferta. Debe ser
--      mayor que 0 y menor que price_minor (sin fechas: la clienta lo quita dejando el campo vacío).
--   2. save_catalog_item gana p_sale_price_minor al final (valor por defecto null = sin oferta; una
--      llamada de 16 argumentos sigue funcionando y deja el producto sin oferta). El panel manda el
--      valor completo en cada guardado, igual que el precio.
--   3. panel_store_catalog devuelve además sale_price_minor para que la tienda tache el precio.
--   4. «Cambios sin publicar» también cuando solo cambia la oferta.
--   import_catalog_items no cambia: un producto importado conserva su oferta (no toca la columna).

alter table public.catalog_items add column sale_price_minor integer;

alter table public.catalog_items
  add constraint catalog_items_sale_price_check
  check (sale_price_minor is null or (sale_price_minor > 0 and sale_price_minor < price_minor));

comment on column public.catalog_items.sale_price_minor is
  'Precio de oferta en centavos (menor que price_minor). null = sin oferta.';

-- 1. «Cambios sin publicar» también por la oferta ----------------------------------------------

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
      and old.sale_price_minor is not distinct from new.sale_price_minor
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

-- 2. save_catalog_item con precio de oferta -------------------------------------------------------

drop function public.save_catalog_item(
  uuid, text, text, integer, text, text, text, jsonb, text, boolean, integer, timestamptz, boolean, jsonb, jsonb, boolean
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
  p_clear_option_stock boolean default false,
  p_sale_price_minor integer default null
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
      image_urls, active, stock, option_stock, sale_price_minor
    ) values (
      p_tenant, v_sku, v_name, p_price_minor, p_currency, v_category,
      nullif(btrim(coalesce(p_description, '')), ''), v_options,
      v_urls, p_active, p_stock, case when v_has_map then p_option_stock end, p_sale_price_minor
    ) returning updated_at into v_updated;
    return jsonb_build_object('status', 'saved', 'sku', v_sku, 'updated_at', v_updated,
      'removed_image_urls', '[]'::jsonb);
  end if;

  -- Alta con SKU dado.
  if p_expected_updated_at is null then
    insert into public.catalog_items (
      tenant_id, sku, name, price_minor, currency, category, description, options,
      image_urls, active, stock, option_stock, sale_price_minor
    ) values (
      p_tenant, v_sku, v_name, p_price_minor, p_currency, v_category,
      nullif(btrim(coalesce(p_description, '')), ''), v_options,
      v_urls, p_active, p_stock, case when v_has_map then p_option_stock end, p_sale_price_minor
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
    sale_price_minor = p_sale_price_minor,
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

-- 3. La tienda recibe el precio de oferta ---------------------------------------------------------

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
  sold_out_options text[],
  sale_price_minor integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select i.sku, i.name, i.description, i.price_minor, i.currency, i.category,
         i.options, i.image_url, i.stock, i.image_urls,
         public.catalog_sold_out_options(i.option_stock),
         i.sale_price_minor
  from public.catalog_items as i
  join public.tenants as t on t.id = i.tenant_id
  where i.tenant_id = p_tenant_id
    and t.catalog_source = 'panel'
    and i.active
  order by i.sku;
$$;

comment on function public.panel_store_catalog(uuid) is
  'Productos activos de un negocio con catálogo en el panel, para el build de la tienda (clave pública). sold_out_options: tallas en 0 (null sin control por talla); nunca las cantidades. sale_price_minor: precio de oferta (null sin oferta). No devuelve nada si el negocio sigue en Sheet.';

-- 4. Permisos --------------------------------------------------------------------------------------

revoke all on function public.catalog_items_mark_panel_changed() from public, anon, authenticated;
revoke all on function public.save_catalog_item(
  uuid, text, text, integer, text, text, text, jsonb, text, boolean, integer, timestamptz, boolean, jsonb, jsonb, boolean, integer
) from public, anon, authenticated;
revoke all on function public.panel_store_catalog(uuid) from public;

grant execute on function public.save_catalog_item(
  uuid, text, text, integer, text, text, text, jsonb, text, boolean, integer, timestamptz, boolean, jsonb, jsonb, boolean, integer
) to service_role;
grant execute on function public.panel_store_catalog(uuid) to anon, authenticated, service_role;
