-- =============================================================================
-- Propósito: pruebas de la migración 20261116120000 (categorías libres y varias fotos por producto):
--   prefijo del SKU sacado de la categoría, lista image_urls con la portada sincronizada por trigger,
--   save_catalog_item con p_image_urls y fotos quitadas, delete_catalog_item, tope de fotos por
--   negocio, panel_changed_at con el orden de las fotos y bucket solo JPEG.
-- Cómo ejecutar: SQL Editor del proyecto de desarrollo, node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test catalog_photos
-- Resultado esperado: todas las filas de cf_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: crea negocios efímeros y los deshace al final.
-- =============================================================================

begin;

create temporary table cf_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_t      uuid := 'f2000000-0000-4000-8000-000000000001';
  v_o      uuid := 'f2000000-0000-4000-8000-000000000002';
  v_now    timestamptz := timezone('utc', now());
  v_a      text;
  v_b      text;
  v_err    text;
  v_err2   text;
  v_json   jsonb;
  v_json2  jsonb;
  v_row    record;
  v_cnt    bigint;
  v_arr    text[];
  v_upd    timestamptz;
  v_sig    text;
  v_order  uuid;
begin
  insert into public.tenants (id, slug, name, country_code, status, paid_until, catalog_source)
  values
    (v_t, 'cf-t', 'Cf t', 'EC', 'active', v_now + interval '10 days', 'panel'),
    (v_o, 'cf-o', 'Cf o', 'EC', 'active', v_now + interval '10 days', 'panel');

  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- CF1: prefijo del SKU = primeras 4 letras/números de la categoría, sin tildes.
  begin
    insert into cf_results values ('CF1',
      public.catalog_sku_prefix('Ropa') = 'ROPA' and public.catalog_sku_prefix('Pan') = 'PAN'
        and public.catalog_sku_prefix('Otros') = 'OTRO' and public.catalog_sku_prefix('Café') = 'CAFE'
        and public.catalog_sku_prefix('ñandú') = 'NAND' and public.catalog_sku_prefix('Bebidas frías') = 'BEBI'
        and public.catalog_sku_prefix('3D impresos') = '3DIM'
        and public.catalog_sku_prefix('  ') = 'PROD' and public.catalog_sku_prefix(null) = 'PROD'
        and public.catalog_sku_prefix('¡¡!!') = 'PROD',
      format('Café=%s ñandú=%s 3D=%s vacío=%s', public.catalog_sku_prefix('Café'),
        public.catalog_sku_prefix('ñandú'), public.catalog_sku_prefix('3D impresos'),
        public.catalog_sku_prefix('  ')));
  exception when others then
    insert into cf_results values ('CF1', false, 'error: ' || sqlerrm);
  end;

  -- CF2: SKU automático con categoría libre; sin categoría PROD; 41 letras se rechaza; el check de
  -- la tabla rechaza espacios en los bordes y vacío.
  begin
    v_json  := public.save_catalog_item(v_t, null, 'A1', 100, 'USD', 'Accesorios', null,
      '{}'::jsonb, 'https://x.invalid/a.jpg', true, null, null);
    v_json2 := public.save_catalog_item(v_t, null, 'A2', 100, 'USD', 'Accesorios', null,
      '{}'::jsonb, 'https://x.invalid/a.jpg', true, null, null);
    v_a := public.save_catalog_item(v_t, null, 'Sin', 100, 'USD', null, null,
      '{}'::jsonb, 'https://x.invalid/a.jpg', true, null, null) ->> 'sku';
    begin
      perform public.save_catalog_item(v_t, null, 'Largo', 100, 'USD', repeat('a', 41), null,
        '{}'::jsonb, 'https://x.invalid/a.jpg', true, null, null);
      v_err := 'aceptó';
    exception when others then v_err := sqlerrm; end;
    begin
      insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, category)
      values (v_t, 'Z-1', 'Z', 100, 'USD', ' Ropa');
      v_err2 := 'aceptó espacio';
    exception when check_violation then v_err2 := 'check'; end;
    begin
      insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, category)
      values (v_t, 'Z-2', 'Z', 100, 'USD', '');
      v_err2 := v_err2 || ' aceptó vacío';
    exception when check_violation then v_err2 := v_err2 || ' check'; end;
    insert into cf_results values ('CF2',
      v_json ->> 'sku' = 'ACCE-001' and v_json2 ->> 'sku' = 'ACCE-002' and v_a = 'PROD-001'
        and v_err = 'save_catalog_item: category too long' and v_err2 = 'check check',
      format('%s %s %s; largo=%s; checks=%s', v_json ->> 'sku', v_json2 ->> 'sku', v_a, v_err, v_err2));
  exception when others then
    insert into cf_results values ('CF2', false, 'error: ' || sqlerrm);
  end;

  -- CF3: image_url y image_urls van juntas: la portada es siempre la primera de la lista.
  begin
    insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, image_url)
    values (v_t, 'C3-1', 'Solo url', 100, 'USD', 'https://x.invalid/a.jpg');
    select image_urls into v_arr from public.catalog_items where tenant_id = v_t and sku = 'C3-1';
    v_a := v_arr::text;
    insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, image_urls)
    values (v_t, 'C3-2', 'Dos', 100, 'USD', array['https://x.invalid/a.jpg', 'https://x.invalid/b.jpg']);
    update public.catalog_items set image_url = 'https://x.invalid/z.jpg' where tenant_id = v_t and sku = 'C3-2';
    select * into v_row from public.catalog_items where tenant_id = v_t and sku = 'C3-2';
    v_b := v_row.image_urls::text || '|' || v_row.image_url;
    update public.catalog_items set image_url = null where tenant_id = v_t and sku = 'C3-2';
    select * into v_row from public.catalog_items where tenant_id = v_t and sku = 'C3-2';
    insert into cf_results values ('CF3',
      v_a = '{https://x.invalid/a.jpg}'
        and v_b = '{https://x.invalid/z.jpg,https://x.invalid/b.jpg}|https://x.invalid/z.jpg'
        and v_row.image_urls = array['https://x.invalid/b.jpg'] and v_row.image_url = 'https://x.invalid/b.jpg',
      format('alta=%s; cambio=%s; quitar=%s|%s', v_a, v_b, v_row.image_urls, v_row.image_url));
  exception when others then
    insert into cf_results values ('CF3', false, 'error: ' || sqlerrm);
  end;

  -- CF4: p_image_urls sin vacíos ni repetidos y en orden; 7 fotos se rechazan y no dejan fila;
  -- la tabla también rechaza 7.
  begin
    v_json := public.save_catalog_item(v_t, 'C4-1', 'Tres', 100, 'USD', 'Ropa', null, '{}'::jsonb,
      null, true, null, null, false, '["a"," ","a","b","c"]'::jsonb);
    select * into v_row from public.catalog_items where tenant_id = v_t and sku = 'C4-1';
    begin
      perform public.save_catalog_item(v_t, 'C4-2', 'Siete', 100, 'USD', 'Ropa', null, '{}'::jsonb,
        null, true, null, null, false, '["a","b","c","d","e","f","g"]'::jsonb);
      v_err := 'aceptó 7';
    exception when others then v_err := sqlerrm; end;
    select count(*) into v_cnt from public.catalog_items where tenant_id = v_t and sku = 'C4-2';
    begin
      update public.catalog_items set image_urls = array['a','b','c','d','e','f','g']
        where tenant_id = v_t and sku = 'C4-1';
      v_err2 := 'aceptó 7 en la tabla';
    exception when check_violation then v_err2 := 'check'; end;
    insert into cf_results values ('CF4',
      v_row.image_urls = array['a','b','c'] and v_row.image_url = 'a'
        and v_err = 'save_catalog_item: at most 6 photos' and v_cnt = 0 and v_err2 = 'check',
      format('lista=%s portada=%s; siete=%s filas=%s; tabla=%s', v_row.image_urls, v_row.image_url, v_err, v_cnt, v_err2));
  exception when others then
    insert into cf_results values ('CF4', false, 'error: ' || sqlerrm);
  end;

  -- CF5: al editar, las fotos que dejaron de usarse se devuelven; una que usa otro producto no.
  begin
    insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, image_urls)
    values (v_t, 'C5-X', 'X', 100, 'USD', array['a5','b5','c5']),
           (v_t, 'C5-Y', 'Y', 100, 'USD', array['c5']);
    select updated_at into v_upd from public.catalog_items where tenant_id = v_t and sku = 'C5-X';
    v_json := public.save_catalog_item(v_t, 'C5-X', 'X', 100, 'USD', null, null, '{}'::jsonb,
      null, true, null, v_upd, false, '["b5"]'::jsonb);
    select * into v_row from public.catalog_items where tenant_id = v_t and sku = 'C5-X';
    insert into cf_results values ('CF5',
      v_json ->> 'status' = 'saved' and v_json -> 'removed_image_urls' = '["a5"]'::jsonb
        and v_row.image_url = 'b5' and v_row.image_urls = array['b5'],
      format('estado=%s quitadas=%s portada=%s', v_json ->> 'status', v_json -> 'removed_image_urls', v_row.image_url));
  exception when others then
    insert into cf_results values ('CF5', false, 'error: ' || sqlerrm);
  end;

  -- CF6: compatibilidad con el owner-api viejo (12 argumentos y p_image_url) y permisos.
  begin
    v_json := public.save_catalog_item(v_t, 'C6-1', 'Viejo', 100, 'USD', 'Ropa', null,
      '{}'::jsonb, 'https://x.invalid/v.jpg', true, null, null);
    select image_urls into v_arr from public.catalog_items where tenant_id = v_t and sku = 'C6-1';
    -- Firma vigente (B8 añadió p_option_stock y p_clear_option_stock al final).
    v_sig := 'public.save_catalog_item(uuid, text, text, integer, text, text, text, jsonb, text, boolean, integer, timestamptz, boolean, jsonb, jsonb, boolean, integer, integer, jsonb)';
    insert into cf_results values ('CF6',
      v_arr = array['https://x.invalid/v.jpg']
        and to_regprocedure('public.save_catalog_item(uuid, text, text, integer, text, text, text, jsonb, text, boolean, integer, timestamptz, boolean)') is null
        and not has_function_privilege('anon', v_sig, 'execute')
        and not has_function_privilege('authenticated', v_sig, 'execute')
        and has_function_privilege('service_role', v_sig, 'execute'),
      format('lista=%s', v_arr));
  exception when others then
    insert into cf_results values ('CF6', false, 'error: ' || sqlerrm);
  end;

  -- CF7: delete_catalog_item.
  begin
    insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, image_urls)
    values (v_t, 'C7-A', 'Sin pedidos', 100, 'USD', array['a7','b7']),
           (v_t, 'C7-B', 'Con pedido', 100, 'USD', array['c7']),
           (v_t, 'C7-C', 'Comparte', 100, 'USD', array['b7']),
           (v_o, 'C7-O', 'Ajeno', 100, 'USD', array['o7']);
    insert into public.orders (tenant_id, order_code, customer_wa_id, subtotal_minor, source,
      buyer_name, fulfillment_method)
    values (v_t, 'PED-CF000007', '593990000007', 100, 'web', 'Cf', 'pickup')
    returning id into v_order;
    insert into public.order_items (tenant_id, order_id, sku, qty, unit_price_minor)
    values (v_t, v_order, 'C7-B', 1, 100);
    v_json := public.delete_catalog_item(v_t, 'C7-A');
    select count(*) into v_cnt from public.catalog_items where tenant_id = v_t and sku = 'C7-A';
    v_a := v_cnt::text;
    v_json2 := public.delete_catalog_item(v_t, 'C7-B');
    select * into v_row from public.catalog_items where tenant_id = v_t and sku = 'C7-B';
    v_b := public.delete_catalog_item(v_t, 'NOEXISTE') ->> 'status';
    v_err := public.delete_catalog_item(v_t, 'C7-O') ->> 'status';
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    begin
      perform public.delete_catalog_item(v_t, 'C7-C');
      v_err2 := 'aceptó a authenticated';
    exception when others then v_err2 := sqlerrm; end;
    perform set_config('request.jwt.claim.role', 'service_role', true);
    insert into cf_results values ('CF7',
      v_json ->> 'status' = 'deleted' and v_json -> 'removed_image_urls' = '["a7"]'::jsonb and v_a = '0'
        and v_json2 ->> 'status' = 'archived' and v_json2 -> 'removed_image_urls' = '[]'::jsonb
        and v_row.active = false and v_row.image_urls = array['c7']
        and v_b = 'not_found' and v_err = 'not_found'
        and v_err2 = 'delete_catalog_item: only service_role may execute',
      format('borrar=%s; con pedido=%s activo=%s; falta=%s; ajeno=%s; rol=%s',
        v_json, v_json2 ->> 'status', v_row.active, v_b, v_err, v_err2));
  exception when others then
    perform set_config('request.jwt.claim.role', 'service_role', true);
    insert into cf_results values ('CF7', false, 'error: ' || sqlerrm);
  end;

  -- CF8: cupo de fotos del negocio (300 menos las fotos distintas que usan sus productos; desde el paso 37).
  begin
    v_b := public.catalog_photo_quota_left(v_t)::text;
    insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, category, image_urls)
    values (v_t, 'Q-1', 'Q', 100, 'USD', 'Otros', array['https://x/1.jpg', 'https://x/2.jpg']),
           (v_o, 'Q-1', 'Q', 100, 'USD', 'Otros', array['https://x/1.jpg']);
    v_a := public.catalog_photo_quota_left(v_t)::text;
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    begin
      perform public.catalog_photo_quota_left(v_t);
      v_err := 'aceptó a authenticated';
    exception when others then v_err := sqlerrm; end;
    perform set_config('request.jwt.claim.role', 'service_role', true);
    insert into cf_results values ('CF8',
      v_a::int = v_b::int - 2 and v_err = 'catalog_photo_quota_left: only service_role may execute',
      format('cupo=%s (antes %s); rol=%s', v_a, v_b, v_err));
  exception when others then
    perform set_config('request.jwt.claim.role', 'service_role', true);
    insert into cf_results values ('CF8', false, 'error: ' || sqlerrm);
  end;

  -- CF9: cambiar solo el orden de las fotos cuenta como cambio sin publicar.
  begin
    insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, image_urls)
    values (v_o, 'C9-1', 'Orden', 100, 'USD', array['a','b']);
    update public.tenants set panel_changed_at = null where id = v_o;
    update public.catalog_items set image_urls = array['b','a'] where tenant_id = v_o and sku = 'C9-1';
    select panel_changed_at into v_upd from public.tenants where id = v_o;
    insert into cf_results values ('CF9', v_upd is not null, format('panel_changed_at=%s', v_upd));
  exception when others then
    insert into cf_results values ('CF9', false, 'error: ' || sqlerrm);
  end;

  -- CF10: la tienda lee image_urls en orden; el bucket solo acepta JPEG y 300 KB.
  begin
    select * into v_row from public.panel_store_catalog(v_t) where sku = 'C4-1';
    select allowed_mime_types, file_size_limit into v_arr, v_cnt from storage.buckets where id = 'catalog-photos';
    insert into cf_results values ('CF10',
      v_row.image_urls = array['a','b','c'] and v_arr = array['image/jpeg'] and v_cnt = 307200,
      format('fotos=%s; mime=%s; tope=%s', v_row.image_urls, v_arr, v_cnt));
  exception when others then
    insert into cf_results values ('CF10', false, 'error: ' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from cf_results order by length(test_id), test_id;

rollback;
