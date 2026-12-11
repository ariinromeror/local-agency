-- B3 (M2): carga de inventario desde el CRM.
--
-- import_catalog_items(p_tenant, p_rows, p_dry_run): recibe hasta 200 filas de producto y las
-- guarda TODAS o NINGUNA (si una fila es inválida no se guarda ni la buena). Reglas:
--   - Actualiza por SKU; sin SKU crea el producto con SKU automático (next_catalog_sku).
--   - Nunca borra: un producto que no viene en las filas no se toca.
--   - Un producto que ya existe nunca cambia «active» (si el dueño lo ocultó, sigue oculto);
--     uno nuevo nace activo (el trigger de cantidad por talla lo apaga si queda en 0).
--   - Reenviar las mismas filas no cambia nada: no sube updated_at ni marca «cambios sin publicar».
--   - p_dry_run = true («solo revisar»): hace el mismo trabajo y lo deshace, así el resultado
--     incluye hasta los errores que solo la base ve y el SKU que se asignaría.
-- Solo service_role (lo llama agency-api con la clave de servicio, nunca el navegador).
--
-- Fila de entrada: { sku, name, price_minor, category, description, options, image_urls, active,
--   stock, option_stock }. Salida: { status: 'ok'|'rejected', dry_run, counts, rows, removed_image_urls }
-- con una entrada por fila: { row, sku, status: 'created'|'updated'|'unchanged'|'error', error }.
-- Errores por fila: invalid_row, duplicate_sku, option_stock_mismatch.
-- removed_image_urls: fotos que ningún producto del negocio usa ya (vacía si no se guardó nada).

create function public.import_catalog_items(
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
  v_active     boolean;
  v_error      text;
  v_status     text;
  v_cur        public.catalog_items%rowtype;
  v_raw        jsonb;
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
      v_values := public.catalog_option_values(v_options);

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
         or (jsonb_typeof(coalesce(v_item -> 'stock', 'null'::jsonb)) = 'number' and v_stock is null) then
        v_error := 'invalid_row';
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

      if v_cur.sku is null then
        insert into public.catalog_items (
          tenant_id, sku, name, price_minor, currency, category, description, options,
          image_urls, active, stock, option_stock
        ) values (
          p_tenant, v_sku, v_name, v_price::integer, v_currency, v_category, v_desc, v_options,
          v_urls, v_active, v_stock, v_map
        );
        v_status := 'created';
        v_created := v_created + 1;
      elsif v_cur.name is not distinct from v_name
        and v_cur.price_minor is not distinct from v_price::integer
        and v_cur.category is not distinct from v_category
        and v_cur.description is not distinct from v_desc
        and v_cur.options is not distinct from v_options
        and v_cur.image_urls is not distinct from v_urls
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
          option_stock = v_map,
          -- Con mapa, el trigger pone la suma; sin él, la cantidad de la fila (null = sin control).
          stock = case when v_map is not null then stock else v_stock end,
          updated_at = clock_timestamp()
        where tenant_id = p_tenant and sku = v_sku;
        v_dropped := v_dropped || array(select u from unnest(v_cur.image_urls) as u where not (u = any(v_urls)));
        v_status := 'updated';
        v_updated := v_updated + 1;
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

revoke all on function public.import_catalog_items(uuid, jsonb, boolean) from public, anon, authenticated;
grant execute on function public.import_catalog_items(uuid, jsonb, boolean) to service_role;

comment on function public.import_catalog_items(uuid, jsonb, boolean) is
  'Carga de inventario del CRM (B3): hasta 200 filas, todo o nada, por SKU, nunca borra. Solo service_role.';
