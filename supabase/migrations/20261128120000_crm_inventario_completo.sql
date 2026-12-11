-- =============================================================================
-- Paso 17 del plan «CRM, dominio e inventario»: inventario completo en el CRM.
--   1. tenants.photo_quota: tope de fotos por negocio (antes fijo en 300, no cabían 1400). Por
--      defecto 300; entre 0 y 5000. Lo cambia el CRM (agency-api, PATCH /tenants/:id).
--   2. catalog_photo_quota_left usa photo_quota en lugar de 300 (misma firma).
--   3. import_catalog_items (misma firma) acepta además por fila sale_price_minor (oferta,
--      entero entre 1 y el precio menos 1, o null), low_stock_alert (entero de 1 a 1000000, o
--      null) e image_colors (foto → color, se limpia contra las fotos y colores de la fila).
--      Clave ausente = no toca lo que el producto ya tiene; clave con null = lo quita.
--      Errores de fila nuevos: invalid_sale_price, invalid_low_stock.
--   4. tenants_with_entitlements (la lista del CRM) devuelve además photo_quota.
-- Todo es retrocompatible: el CRM viejo no manda las claves nuevas.
-- =============================================================================

alter table public.tenants add column photo_quota integer not null default 300;

alter table public.tenants
  add constraint tenants_photo_quota_check check (photo_quota between 0 and 5000);

comment on column public.tenants.photo_quota is
  'Tope de fotos (archivos en catalog-photos) del negocio. Por defecto 300; lo cambia el CRM.';

create or replace function public.catalog_photo_quota_left(p_tenant uuid)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_count integer;
  v_quota integer;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'catalog_photo_quota_left: only service_role may execute';
  end if;

  select count(*)::integer into v_count
    from storage.objects
    where bucket_id = 'catalog-photos' and name like p_tenant::text || '/%';

  select t.photo_quota into v_quota from public.tenants as t where t.id = p_tenant;

  return greatest(0, coalesce(v_quota, 300) - v_count);
end;
$$;

create or replace function public.import_catalog_items(
  p_tenant uuid,
  p_rows jsonb,
  p_dry_run boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_currency   text;
  v_item       jsonb;
  v_i          integer := 0;
  v_results    jsonb := '[]'::jsonb;
  v_created    integer := 0;
  v_updated    integer := 0;
  v_unchanged  integer := 0;
  v_errors     integer := 0;
  v_seen       text[] := '{}';
  v_dropped    text[] := '{}';
  v_removed    jsonb := '[]'::jsonb;
  v_dry        boolean := coalesce(p_dry_run, false);
  v_sku        text;
  v_name       text;
  v_price      numeric;
  v_category   text;
  v_desc       text;
  v_options    jsonb;
  v_values     text[];
  v_urls       text[];
  v_url        text;
  v_stock      integer;
  v_map        jsonb;
  v_colors     jsonb;
  v_active     boolean;
  v_error      text;
  v_status     text;
  v_cur        public.catalog_items%rowtype;
  v_raw        jsonb;
  v_sale       numeric;
  v_low        numeric;
  v_has_sale   boolean;
  v_has_low    boolean;
  v_has_colors boolean;
  v_new_sale   integer;
  v_new_low    integer;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'import_catalog_items: only service_role may execute';
  end if;

  if p_tenant is null or p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'import_catalog_items: tenant and rows (a list) are required';
  end if;
  if jsonb_array_length(p_rows) > 200 then
    raise exception 'import_catalog_items: too many rows (max 200)';
  end if;

  select c.currency into v_currency
    from public.tenants as t
    join public.countries as c on c.code = t.country_code
    where t.id = p_tenant;
  if v_currency is null then
    raise exception 'import_catalog_items: tenant not found';
  end if;

  -- Dos cargas del mismo negocio se turnan (next_catalog_sku bloquea lo mismo).
  perform 1 from public.tenants where id = p_tenant for update;

  begin
    for v_item in select e.value from jsonb_array_elements(p_rows) as e loop
      v_i := v_i + 1;
      v_error := null;
      v_status := null;

      -- Lectura y validación de la fila.
      v_sku := nullif(upper(btrim(coalesce(v_item ->> 'sku', ''))), '');
      v_name := nullif(btrim(coalesce(v_item ->> 'name', '')), '');
      v_category := nullif(btrim(regexp_replace(coalesce(v_item ->> 'category', ''), '\s+', ' ', 'g')), '');
      v_desc := nullif(btrim(coalesce(v_item ->> 'description', '')), '');
      v_price := case when jsonb_typeof(v_item -> 'price_minor') = 'number'
                      then (v_item ->> 'price_minor')::numeric end;
      v_options := coalesce(nullif(v_item -> 'options', 'null'::jsonb), '{}'::jsonb);
      v_values := public.catalog_variant_keys(v_options);

      v_urls := '{}';
      v_raw := coalesce(nullif(v_item -> 'image_urls', 'null'::jsonb), '[]'::jsonb);
      if jsonb_typeof(v_raw) = 'array' then
        for v_url in select jsonb_array_elements_text(v_raw) loop
          v_url := nullif(btrim(v_url), '');
          if v_url is not null and not (v_url = any(v_urls)) then
            v_urls := v_urls || v_url;
          end if;
        end loop;
      end if;

      v_stock := null;
      v_raw := coalesce(nullif(v_item -> 'stock', 'null'::jsonb), 'null'::jsonb);
      if jsonb_typeof(v_raw) = 'number' and (v_raw #>> '{}') ~ '^[0-9]{1,10}$'
         and (v_raw #>> '{}')::numeric <= 2147483647 then
        v_stock := (v_raw #>> '{}')::integer;
      end if;

      -- Claves nuevas (opcionales): ausente = no se toca; presente con null = se quita.
      v_has_sale := v_item ? 'sale_price_minor';
      v_has_low := v_item ? 'low_stock_alert';
      v_has_colors := v_item ? 'image_colors' and jsonb_typeof(v_item -> 'image_colors') <> 'null';
      v_sale := case when jsonb_typeof(v_item -> 'sale_price_minor') = 'number'
                     then (v_item ->> 'sale_price_minor')::numeric end;
      v_low := case when jsonb_typeof(v_item -> 'low_stock_alert') = 'number'
                    then (v_item ->> 'low_stock_alert')::numeric end;

      v_map := nullif(v_item -> 'option_stock', 'null'::jsonb);
      v_active := case when jsonb_typeof(v_item -> 'active') = 'boolean'
                       then (v_item ->> 'active')::boolean else true end;

      if v_name is null or char_length(v_name) > 120
         or v_price is null or v_price <= 0 or v_price > 2147483647 or v_price <> trunc(v_price)
         or v_category is null or char_length(v_category) > 40
         or jsonb_typeof(v_options) <> 'object'
         or jsonb_typeof(coalesce(v_item -> 'image_urls', '[]'::jsonb)) <> 'array'
         or cardinality(v_urls) not between 1 and 6
         or (jsonb_typeof(coalesce(v_item -> 'stock', 'null'::jsonb)) not in ('null', 'number'))
         or (jsonb_typeof(coalesce(v_item -> 'stock', 'null'::jsonb)) = 'number' and v_stock is null)
         or (v_has_colors and jsonb_typeof(v_item -> 'image_colors') <> 'object') then
        v_error := 'invalid_row';
      elsif v_has_sale and jsonb_typeof(v_item -> 'sale_price_minor') <> 'null'
            and (v_sale is null or v_sale <= 0 or v_sale >= v_price or v_sale <> trunc(v_sale)) then
        v_error := 'invalid_sale_price';
      elsif v_has_low and jsonb_typeof(v_item -> 'low_stock_alert') <> 'null'
            and (v_low is null or v_low < 1 or v_low > 1000000 or v_low <> trunc(v_low)) then
        v_error := 'invalid_low_stock';
      elsif v_sku is not null and v_sku = any(v_seen) then
        v_error := 'duplicate_sku';
      elsif v_map is not null
            and not (public.catalog_option_stock_valid(v_map)
                     and public.catalog_option_stock_matches(v_map, v_values)) then
        v_error := 'option_stock_mismatch';
      end if;
      if v_sku is not null then
        v_seen := v_seen || v_sku;
      end if;

      if v_error is not null then
        v_errors := v_errors + 1;
        v_results := v_results || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
          'row', v_i, 'sku', v_sku, 'status', 'error', 'error', v_error)));
        continue;
      end if;

      -- Producto nuevo (SKU automático o SKU que no existe) o ya existente (sin fila: todo null).
      if v_sku is null then
        v_sku := public.next_catalog_sku(p_tenant, v_category);
      end if;
      select * into v_cur from public.catalog_items where tenant_id = p_tenant and sku = v_sku;

      -- Fila sin oferta propia sobre un producto con oferta: si el precio nuevo la deja igual o
      -- por encima, es un error de la fila (antes saltaba la restricción de la tabla).
      if v_cur.sku is not null and not v_has_sale
         and v_cur.sale_price_minor is not null and v_cur.sale_price_minor >= v_price then
        v_errors := v_errors + 1;
        v_results := v_results || jsonb_build_array(jsonb_build_object(
          'row', v_i, 'sku', v_sku, 'status', 'error', 'error', 'invalid_sale_price'));
        continue;
      end if;

      if v_cur.sku is null then
        insert into public.catalog_items (
          tenant_id, sku, name, price_minor, currency, category, description, options,
          image_urls, active, stock, option_stock, sale_price_minor, low_stock_alert, image_colors
        ) values (
          p_tenant, v_sku, v_name, v_price::integer, v_currency, v_category, v_desc, v_options,
          v_urls, v_active, v_stock, v_map, v_sale::integer, v_low::integer,
          case when v_has_colors
               then public.catalog_clean_image_colors(v_item -> 'image_colors', v_urls, v_options)
               else '{}'::jsonb end
        );
        v_status := 'created';
        v_created := v_created + 1;
      else
        -- Las fotos por color que ya no valen con las opciones y fotos de la fila se quitan.
        v_colors := public.catalog_clean_image_colors(
          case when v_has_colors then v_item -> 'image_colors' else v_cur.image_colors end,
          v_urls, v_options);
        v_new_sale := case when v_has_sale then v_sale::integer else v_cur.sale_price_minor end;
        v_new_low := case when v_has_low then v_low::integer else v_cur.low_stock_alert end;
        if v_cur.name is not distinct from v_name
          and v_cur.price_minor is not distinct from v_price::integer
          and v_cur.category is not distinct from v_category
          and v_cur.description is not distinct from v_desc
          and v_cur.options is not distinct from v_options
          and v_cur.image_urls is not distinct from v_urls
          and v_cur.image_colors is not distinct from v_colors
          and v_cur.sale_price_minor is not distinct from v_new_sale
          and v_cur.low_stock_alert is not distinct from v_new_low
          and v_cur.option_stock is not distinct from v_map
          and (v_map is not null or v_cur.stock is not distinct from v_stock) then
          v_status := 'unchanged';
          v_unchanged := v_unchanged + 1;
        else
          update public.catalog_items set
            name = v_name,
            price_minor = v_price::integer,
            category = v_category,
            description = v_desc,
            options = v_options,
            image_urls = v_urls,
            image_colors = v_colors,
            sale_price_minor = v_new_sale,
            low_stock_alert = v_new_low,
            option_stock = v_map,
            -- Con mapa, el trigger pone la suma; sin él, la cantidad de la fila (null = sin control).
            stock = case when v_map is not null then stock else v_stock end,
            updated_at = clock_timestamp()
          where tenant_id = p_tenant and sku = v_sku;
          v_dropped := v_dropped || array(select u from unnest(v_cur.image_urls) as u where not (u = any(v_urls)));
          v_status := 'updated';
          v_updated := v_updated + 1;
        end if;
      end if;

      v_results := v_results || jsonb_build_array(jsonb_build_object(
        'row', v_i, 'sku', v_sku, 'status', v_status));
    end loop;

    -- Fotos que ya ningún producto del negocio usa, vistas con todo el lote aplicado.
    select coalesce(jsonb_agg(distinct u), '[]'::jsonb) into v_removed
      from unnest(v_dropped) as u
      where not exists (
        select 1 from public.catalog_items as o
        where o.tenant_id = p_tenant and u = any(o.image_urls));

    -- Con errores, o solo revisando, se deshace todo lo escrito (los resultados se conservan).
    if v_errors > 0 or v_dry then
      raise exception 'import_catalog_items: undo' using errcode = 'IC001';
    end if;
  exception
    when sqlstate 'IC001' then
      null;
  end;

  return jsonb_build_object(
    'status', case when v_errors > 0 then 'rejected' else 'ok' end,
    'dry_run', v_dry,
    'counts', jsonb_build_object('created', v_created, 'updated', v_updated, 'unchanged', v_unchanged),
    'rows', v_results,
    'removed_image_urls', case when v_errors > 0 or v_dry then '[]'::jsonb else v_removed end
  );
end;
$$;

-- 4. El listado de negocios trae el tope de fotos de cada uno (misma firma, una clave más).
create or replace function public.tenants_with_entitlements()
returns setof jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'tenants_with_entitlements: only service_role may execute';
  end if;

  return query
  select jsonb_build_object(
    'id', t.id,
    'slug', t.slug,
    'name', t.name,
    'country_code', t.country_code,
    'status', t.status,
    'paid_until', t.paid_until,
    'order_channel', t.order_channel,
    'fulfillment_methods', t.fulfillment_methods,
    'trial_days', t.trial_days,
    'plan_days', t.plan_days,
    'branding', t.branding,
    'photo_quota', t.photo_quota,
    'integrations', coalesce(
      (select jsonb_object_agg(i.kind, i.external_id)
       from public.tenant_integrations as i
       where i.tenant_id = t.id),
      '{}'::jsonb),
    'entitlements', public.tenant_entitlements(t.id)
  )
  from public.tenants as t
  order by t.slug;
end;
$$;

-- Los permisos de las tres funciones no cambian (create or replace los conserva); se repiten por claridad.
revoke all on function public.tenants_with_entitlements() from public, anon, authenticated;
revoke all on function public.catalog_photo_quota_left(uuid) from public, anon, authenticated;
revoke all on function public.import_catalog_items(uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.tenants_with_entitlements() to service_role;
grant execute on function public.catalog_photo_quota_left(uuid) to service_role;
grant execute on function public.import_catalog_items(uuid, jsonb, boolean) to service_role;
