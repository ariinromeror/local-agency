-- Colores (Boutique para ropa, Task 13).
--
-- Un producto puede tener colores además de tallas. Forma guardada (la misma que las reglas de
-- packages/core/src/product-input.ts):
--   - options: { "Opciones": [tallas], "Colores": [colores] }; cualquiera de las dos puede faltar.
--   - option_stock: sin colores { "S": 3 } (como hoy); con colores y tallas { "Negro|S": 3 };
--     con colores sin tallas { "Negro": 3 }. Las claves son catalog_variant_keys(options).
--   - image_colors: { "<url de la foto>": "Negro" }. Una foto que no aparece sirve para todos.
--
-- Lo que cambia (aditivo: un producto sin colores se comporta exactamente como antes):
--   1. catalog_variant_keys(options): colores × tallas (misma regla que variantKeys). Sin colores
--      devuelve lo mismo que catalog_option_values. save_catalog_item e import_catalog_items la
--      usan para comparar el mapa de cantidades.
--   2. order_line_option: un pedido con color y talla baja «color|talla»; solo color, «color»; si
--      no, la regla de siempre ({"opcion":"M"} sigue valiendo). confirm_order NO cambia: ya usa
--      order_line_option.
--   3. catalog_items.image_colors y save_catalog_item con p_image_colors al final (por defecto
--      '{}'; el panel manda el valor completo en cada guardado, como el precio y la oferta). Las
--      claves deben ser fotos del producto y los valores colores que existen, si no
--      status: 'image_colors_mismatch'.
--   4. import_catalog_items (misma firma): una fila sin colores sobre un producto con colores lo
--      deja solo con tallas y su mapa; las fotos por color que ya no valen se quitan.
--   5. panel_store_catalog devuelve además image_colors. sold_out_options sigue devolviendo las
--      claves en 0 (ahora pueden ser «Negro|M»).
--   6. Cambiar solo la foto de un color cuenta como «cambio sin publicar».

-- 1. Variantes --------------------------------------------------------------------------------

-- Colores del producto: valores de «Colores», recortados, sin vacíos ni repetidos, en orden.
create function public.catalog_colors(p_options jsonb)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_out text[] := '{}';
  v_val text;
begin
  if p_options is null or jsonb_typeof(p_options) <> 'object'
     or jsonb_typeof(p_options -> 'Colores') is distinct from 'array' then
    return v_out;
  end if;
  for v_val in
    select btrim(a.v)
    from jsonb_array_elements_text(p_options -> 'Colores') with ordinality as a(v, n)
    order by a.n
  loop
    if v_val <> '' and not (v_val = any(v_out)) then
      v_out := v_out || v_val;
    end if;
  end loop;
  return v_out;
end;
$$;

-- Las claves del mapa de cantidades: colores × tallas, en ese orden; sin colores, las tallas de
-- siempre; sin tallas, los colores.
create function public.catalog_variant_keys(p_options jsonb)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_options jsonb := case when p_options is null or jsonb_typeof(p_options) <> 'object'
                          then '{}'::jsonb else p_options end;
  v_colors  text[] := public.catalog_colors(v_options);
  v_sizes   text[] := public.catalog_option_values(v_options - 'Colores');
begin
  if cardinality(v_colors) = 0 then
    return v_sizes;
  end if;
  if cardinality(v_sizes) = 0 then
    return v_colors;
  end if;
  return array(
    select c || '|' || z
    from unnest(v_colors) with ordinality as c(c, ci)
    cross join unnest(v_sizes) with ordinality as z(z, zi)
    order by c.ci, z.zi);
end;
$$;

-- Fotos por color: objeto cuyas claves son fotos del producto y cuyos valores son sus colores.
create function public.catalog_image_colors_valid(p_image_colors jsonb, p_urls text[], p_options jsonb)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_colors text[] := public.catalog_colors(p_options);
begin
  if p_image_colors is null or jsonb_typeof(p_image_colors) <> 'object' then
    return false;
  end if;
  return not exists (
    select 1
    from jsonb_each(p_image_colors) as e(k, v)
    where not (e.k = any(coalesce(p_urls, '{}')))
       or jsonb_typeof(e.v) <> 'string'
       or not ((e.v #>> '{}') = any(v_colors)));
end;
$$;

-- Lo mismo, pero quitando lo que ya no vale en vez de rechazar (lo usa la carga de inventario).
create function public.catalog_clean_image_colors(p_image_colors jsonb, p_urls text[], p_options jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_colors text[] := public.catalog_colors(p_options);
begin
  if p_image_colors is null or jsonb_typeof(p_image_colors) <> 'object' then
    return '{}'::jsonb;
  end if;
  return coalesce((
    select jsonb_object_agg(e.k, e.v)
    from jsonb_each(p_image_colors) as e(k, v)
    where e.k = any(coalesce(p_urls, '{}'))
      and jsonb_typeof(e.v) = 'string'
      and (e.v #>> '{}') = any(v_colors)
  ), '{}'::jsonb);
end;
$$;

-- 2. order_line_option con color y talla -------------------------------------------------------
-- Misma firma. Con color: «color|talla» (o «color» si no hay talla); sin color, la regla de antes.

create or replace function public.order_line_option(p_options jsonb, p_option_stock jsonb)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_opt   text;
  v_color text;
  v_size  text;
begin
  if p_options is null or jsonb_typeof(p_options) <> 'object' then
    return '';
  end if;
  v_color := nullif(btrim(coalesce(p_options ->> 'color', '')), '');
  v_size := nullif(btrim(coalesce(p_options ->> 'talla', '')), '');
  if v_color is not null then
    return case when v_size is null then v_color else v_color || '|' || v_size end;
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

-- 3. Columna image_colors y save_catalog_item --------------------------------------------------

alter table public.catalog_items add column image_colors jsonb not null default '{}'::jsonb;

alter table public.catalog_items
  add constraint catalog_items_image_colors_check
  check (jsonb_typeof(image_colors) = 'object');

comment on column public.catalog_items.image_colors is
  'Foto → color: {"https://…/a.jpg":"Negro"}. Una foto que no aparece sirve para todos los colores. Las claves son fotos de image_urls y los valores, colores de options.Colores.';

drop function public.save_catalog_item(
  uuid, text, text, integer, text, text, text, jsonb, text, boolean, integer, timestamptz, boolean, jsonb, jsonb, boolean, integer, integer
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
  p_low_stock_alert integer default null,
  p_image_colors jsonb default '{}'::jsonb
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
  v_colors   jsonb := coalesce(nullif(p_image_colors, 'null'::jsonb), '{}'::jsonb);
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

  -- Cantidad por variante (talla, color o «color|talla»): el mapa debe tener exactamente esas claves.
  v_values := public.catalog_variant_keys(v_options);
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

  -- Fotos por color: solo fotos de este producto y colores que existen.
  if not public.catalog_image_colors_valid(v_colors, v_urls, v_options) then
    return jsonb_build_object('status', 'image_colors_mismatch', 'sku', v_sku);
  end if;

  -- Alta con SKU automático (con mapa, stock lo pone el trigger).
  if v_sku is null then
    v_sku := public.next_catalog_sku(p_tenant, v_category);
    insert into public.catalog_items (
      tenant_id, sku, name, price_minor, currency, category, description, options,
      image_urls, active, stock, option_stock, sale_price_minor, low_stock_alert, image_colors
    ) values (
      p_tenant, v_sku, v_name, p_price_minor, p_currency, v_category,
      nullif(btrim(coalesce(p_description, '')), ''), v_options,
      v_urls, p_active, p_stock, case when v_has_map then p_option_stock end, p_sale_price_minor,
      p_low_stock_alert, v_colors
    ) returning updated_at into v_updated;
    return jsonb_build_object('status', 'saved', 'sku', v_sku, 'updated_at', v_updated,
      'removed_image_urls', '[]'::jsonb);
  end if;

  -- Alta con SKU dado.
  if p_expected_updated_at is null then
    insert into public.catalog_items (
      tenant_id, sku, name, price_minor, currency, category, description, options,
      image_urls, active, stock, option_stock, sale_price_minor, low_stock_alert, image_colors
    ) values (
      p_tenant, v_sku, v_name, p_price_minor, p_currency, v_category,
      nullif(btrim(coalesce(p_description, '')), ''), v_options,
      v_urls, p_active, p_stock, case when v_has_map then p_option_stock end, p_sale_price_minor,
      p_low_stock_alert, v_colors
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
  -- coincidiendo con las variantes (si el dueño cambió tallas o colores, el panel manda el mapa completo).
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
    image_colors = v_colors,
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

-- 4. import_catalog_items con variantes (misma firma) ------------------------------------------
-- Dos cambios respecto a 20261118120000: el mapa se compara con catalog_variant_keys y, al
-- actualizar, las fotos por color que ya no valen (la fila perdió el color o la foto) se quitan.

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
      else
        -- Las fotos por color que ya no valen con las opciones y fotos de la fila se quitan.
        v_colors := public.catalog_clean_image_colors(v_cur.image_colors, v_urls, v_options);
        if v_cur.name is not distinct from v_name
          and v_cur.price_minor is not distinct from v_price::integer
          and v_cur.category is not distinct from v_category
          and v_cur.description is not distinct from v_desc
          and v_cur.options is not distinct from v_options
          and v_cur.image_urls is not distinct from v_urls
          and v_cur.image_colors is not distinct from v_colors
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

-- 5. La tienda recibe image_colors --------------------------------------------------------------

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
  sale_price_minor integer,
  image_colors jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  select i.sku, i.name, i.description, i.price_minor, i.currency, i.category,
         i.options, i.image_url, i.stock, i.image_urls,
         public.catalog_sold_out_options(i.option_stock),
         i.sale_price_minor,
         i.image_colors
  from public.catalog_items as i
  join public.tenants as t on t.id = i.tenant_id
  where i.tenant_id = p_tenant_id
    and t.catalog_source = 'panel'
    and i.active
  order by i.sku;
$$;

comment on function public.panel_store_catalog(uuid) is
  'Productos activos de un negocio con catálogo en el panel, para el build de la tienda (clave pública). sold_out_options: variantes en 0 («M» o «Negro|M»; null sin control por talla); nunca las cantidades. sale_price_minor: precio de oferta (null sin oferta). image_colors: foto → color. No devuelve nada si el negocio sigue en Sheet.';

-- 6. Cambiar la foto de un color cuenta como «cambio sin publicar» -------------------------------
-- Mismo cuerpo que 20261122120000_precio_oferta.sql, con image_colors en la comparación.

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
      and old.image_colors is not distinct from new.image_colors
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

-- 7. Permisos ------------------------------------------------------------------------------------

revoke all on function public.catalog_colors(jsonb) from public, anon, authenticated;
revoke all on function public.catalog_variant_keys(jsonb) from public, anon, authenticated;
revoke all on function public.catalog_image_colors_valid(jsonb, text[], jsonb) from public, anon, authenticated;
revoke all on function public.catalog_clean_image_colors(jsonb, text[], jsonb) from public, anon, authenticated;
revoke all on function public.catalog_items_mark_panel_changed() from public, anon, authenticated;
revoke all on function public.save_catalog_item(
  uuid, text, text, integer, text, text, text, jsonb, text, boolean, integer, timestamptz, boolean, jsonb, jsonb, boolean, integer, integer, jsonb
) from public, anon, authenticated;
revoke all on function public.panel_store_catalog(uuid) from public;

grant execute on function public.save_catalog_item(
  uuid, text, text, integer, text, text, text, jsonb, text, boolean, integer, timestamptz, boolean, jsonb, jsonb, boolean, integer, integer, jsonb
) to service_role;
grant execute on function public.panel_store_catalog(uuid) to anon, authenticated, service_role;
