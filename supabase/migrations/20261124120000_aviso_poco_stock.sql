-- Aviso de poco stock (Boutique para ropa, Task 9).
--
-- Lo que cambia (aditivo: lo que ya existe sigue funcionando sin tocarlo):
--   1. catalog_items.low_stock_alert: la dueña pide aviso cuando el total del producto baja de
--      este número (entero de 1 a 1000000); null = sin aviso. Es solo para el panel de la dueña:
--      panel_store_catalog NO lo devuelve y cambiarlo NO cuenta como «cambio sin publicar».
--   2. save_catalog_item gana p_low_stock_alert al final (valor por defecto null = sin aviso). El
--      panel manda el valor completo en cada guardado, igual que el precio y la oferta.
--   import_catalog_items no cambia: un producto importado conserva su aviso.

alter table public.catalog_items add column low_stock_alert integer;

alter table public.catalog_items
  add constraint catalog_items_low_stock_alert_check
  check (low_stock_alert is null or (low_stock_alert between 1 and 1000000));

comment on column public.catalog_items.low_stock_alert is
  'Avisar a la dueña cuando stock baje de este número. null = sin aviso. Solo para el panel; la tienda no lo recibe.';

drop function public.save_catalog_item(
  uuid, text, text, integer, text, text, text, jsonb, text, boolean, integer, timestamptz, boolean, jsonb, jsonb, boolean, integer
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
  p_sale_price_minor integer default null,
  p_low_stock_alert integer default null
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
      image_urls, active, stock, option_stock, sale_price_minor, low_stock_alert
    ) values (
      p_tenant, v_sku, v_name, p_price_minor, p_currency, v_category,
      nullif(btrim(coalesce(p_description, '')), ''), v_options,
      v_urls, p_active, p_stock, case when v_has_map then p_option_stock end, p_sale_price_minor, p_low_stock_alert
    ) returning updated_at into v_updated;
    return jsonb_build_object('status', 'saved', 'sku', v_sku, 'updated_at', v_updated,
      'removed_image_urls', '[]'::jsonb);
  end if;

  -- Alta con SKU dado.
  if p_expected_updated_at is null then
    insert into public.catalog_items (
      tenant_id, sku, name, price_minor, currency, category, description, options,
      image_urls, active, stock, option_stock, sale_price_minor, low_stock_alert
    ) values (
      p_tenant, v_sku, v_name, p_price_minor, p_currency, v_category,
      nullif(btrim(coalesce(p_description, '')), ''), v_options,
      v_urls, p_active, p_stock, case when v_has_map then p_option_stock end, p_sale_price_minor, p_low_stock_alert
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
    low_stock_alert = p_low_stock_alert,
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

revoke all on function public.save_catalog_item(
  uuid, text, text, integer, text, text, text, jsonb, text, boolean, integer, timestamptz, boolean, jsonb, jsonb, boolean, integer, integer
) from public, anon, authenticated;
grant execute on function public.save_catalog_item(
  uuid, text, text, integer, text, text, text, jsonb, text, boolean, integer, timestamptz, boolean, jsonb, jsonb, boolean, integer, integer
) to service_role;
