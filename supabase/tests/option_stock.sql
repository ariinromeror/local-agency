-- =============================================================================
-- Propósito: pruebas de la migración 20261117120000 (B8, cantidad por talla): option_stock con
--   stock = suma, save_catalog_item con p_option_stock y p_clear_option_stock, confirm_order que
--   baja solo la talla pedida, panel_changed_at al agotarse o volver una talla y
--   panel_store_catalog con sold_out_options (sin exponer cantidades por talla).
-- Cómo ejecutar: SQL Editor del proyecto de desarrollo, node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test option_stock
-- Resultado esperado: todas las filas de os_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: crea negocios efímeros y los deshace al final.
-- =============================================================================

begin;

create temporary table os_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_t      uuid := 'f3000000-0000-4000-8000-000000000001';
  v_s      uuid := 'f3000000-0000-4000-8000-000000000002';
  v_now    timestamptz := timezone('utc', now());
  v_opts   jsonb := '{"Opciones":["S","M","L"]}';
  v_json   jsonb;
  v_json2  jsonb;
  v_row    record;
  v_cnt    bigint;
  v_bad    integer;
  v_err    text;
  v_upd    timestamptz;
  v_mark   timestamptz;
  v_mark2  timestamptz;
  v_mark3  timestamptz;
  v_sig    text;
  v_res    text;
begin
  insert into public.tenants (id, slug, name, country_code, status, paid_until, catalog_source)
  values
    (v_t, 'os-t', 'Os t', 'EC', 'active', v_now + interval '10 days', 'panel');

  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- OS1: alta con cantidad por talla → stock = suma; todo en 0 desactiva; el check rechaza basura.
  begin
    v_json := public.save_catalog_item(v_t, 'OS1', 'Camiseta', 1000, 'USD', 'Ropa', null, v_opts,
      null, true, null, null, false, null, '{"S":3,"M":2,"L":0}'::jsonb, false);
    select stock, option_stock, active into v_row from public.catalog_items where tenant_id = v_t and sku = 'OS1';
    v_res := format('alta=%s stock=%s mapa=%s', v_json ->> 'status', v_row.stock, v_row.option_stock);
    if not (v_json ->> 'status' = 'saved' and v_row.stock = 5 and v_row.active
            and v_row.option_stock = '{"S":3,"M":2,"L":0}'::jsonb) then
      raise exception 'alta: %', v_res;
    end if;
    update public.catalog_items set option_stock = '{"S":0,"M":0,"L":0}' where tenant_id = v_t and sku = 'OS1';
    select stock, active into v_row from public.catalog_items where tenant_id = v_t and sku = 'OS1';
    if not (v_row.stock = 0 and v_row.active is false) then
      raise exception 'cero: stock=% activo=%', v_row.stock, v_row.active;
    end if;
    v_bad := 0;
    begin update public.catalog_items set option_stock = '{"S":-1}' where tenant_id = v_t and sku = 'OS1';
    exception when check_violation then v_bad := v_bad + 1; end;
    begin update public.catalog_items set option_stock = '{"S":1.5}' where tenant_id = v_t and sku = 'OS1';
    exception when check_violation then v_bad := v_bad + 1; end;
    begin update public.catalog_items set option_stock = '{"S":1000001}' where tenant_id = v_t and sku = 'OS1';
    exception when check_violation then v_bad := v_bad + 1; end;
    begin update public.catalog_items set option_stock = '{}' where tenant_id = v_t and sku = 'OS1';
    exception when check_violation then v_bad := v_bad + 1; end;
    begin update public.catalog_items set option_stock = '[1]' where tenant_id = v_t and sku = 'OS1';
    exception when check_violation then v_bad := v_bad + 1; end;
    begin update public.catalog_items set option_stock = '{"S":"3"}' where tenant_id = v_t and sku = 'OS1';
    exception when check_violation then v_bad := v_bad + 1; end;
    insert into os_results values ('OS1', v_bad = 6, format('%s; rechazos=%s de 6', v_res, v_bad));
  exception when others then
    insert into os_results values ('OS1', false, 'error: ' || sqlerrm);
  end;

  -- OS2: las claves del mapa deben ser exactamente las opciones.
  begin
    v_json := public.save_catalog_item(v_t, 'OS2-A', 'Mal', 1000, 'USD', 'Ropa', null, v_opts,
      null, true, null, null, false, null, '{"S":1,"M":1}'::jsonb, false);
    select count(*) into v_cnt from public.catalog_items where tenant_id = v_t and sku = 'OS2-A';
    v_json2 := public.save_catalog_item(v_t, null, 'Mal auto', 1000, 'USD', 'Ropa', null, v_opts,
      null, true, null, null, false, null, '{"S":1,"M":1,"L":1,"XL":1}'::jsonb, false);
    perform public.save_catalog_item(v_t, 'OS2-B', 'Bien', 1000, 'USD', 'Ropa', null,
      '{"Opciones":["S","M"]}'::jsonb, null, true, null, null, false, null, '{"S":1,"M":1}'::jsonb, false);
    select updated_at into v_upd from public.catalog_items where tenant_id = v_t and sku = 'OS2-B';
    v_res := public.save_catalog_item(v_t, 'OS2-B', 'Bien', 1000, 'USD', 'Ropa', null, v_opts,
      null, true, null, v_upd) ->> 'status';
    select options, option_stock into v_row from public.catalog_items where tenant_id = v_t and sku = 'OS2-B';
    insert into os_results values ('OS2',
      v_json ->> 'status' = 'option_stock_mismatch' and v_cnt = 0
        and v_json2 ->> 'status' = 'option_stock_mismatch'
        and v_res = 'option_stock_mismatch'
        and v_row.options = '{"Opciones":["S","M"]}'::jsonb and v_row.option_stock = '{"S":1,"M":1}'::jsonb,
      format('alta=%s filas=%s auto=%s edición=%s fila=%s', v_json, v_cnt, v_json2, v_res, to_jsonb(v_row)));
  exception when others then
    insert into os_results values ('OS2', false, 'error: ' || sqlerrm);
  end;

  -- OS3: el owner-api viejo (14 argumentos) con p_stock no rompe la suma ni el mapa.
  begin
    perform public.save_catalog_item(v_t, 'OS3', 'Polo', 1000, 'USD', 'Ropa', null, v_opts,
      null, true, null, null, false, null, '{"S":1,"M":2,"L":3}'::jsonb, false);
    select updated_at into v_upd from public.catalog_items where tenant_id = v_t and sku = 'OS3';
    v_json := public.save_catalog_item(v_t, 'OS3', 'Polo nuevo', 1000, 'USD', 'Ropa', null, v_opts,
      null, true, 99, v_upd, false, null);
    select name, stock, option_stock into v_row from public.catalog_items where tenant_id = v_t and sku = 'OS3';
    insert into os_results values ('OS3',
      v_json ->> 'status' = 'saved' and v_row.name = 'Polo nuevo' and v_row.stock = 6
        and v_row.option_stock = '{"S":1,"M":2,"L":3}'::jsonb,
      format('json=%s fila=%s', v_json, to_jsonb(v_row)));
  exception when others then
    insert into os_results values ('OS3', false, 'error: ' || sqlerrm);
  end;

  -- OS4: volver a cantidad única.
  begin
    perform public.save_catalog_item(v_t, 'OS4', 'Gorra', 1000, 'USD', 'Ropa', null, v_opts,
      null, true, null, null, false, null, '{"S":1,"M":1,"L":1}'::jsonb, false);
    select updated_at into v_upd from public.catalog_items where tenant_id = v_t and sku = 'OS4';
    v_json := public.save_catalog_item(v_t, 'OS4', 'Gorra', 1000, 'USD', 'Ropa', null, v_opts,
      null, true, 7, v_upd, false, null, null, true);
    select stock, option_stock, updated_at into v_row from public.catalog_items where tenant_id = v_t and sku = 'OS4';
    v_res := format('total: %s stock=%s mapa=%s', v_json ->> 'status', v_row.stock, v_row.option_stock);
    if not (v_json ->> 'status' = 'saved' and v_row.stock = 7 and v_row.option_stock is null) then
      raise exception '%', v_res;
    end if;
    -- De nuevo por talla y luego a «sin control».
    v_json := public.save_catalog_item(v_t, 'OS4', 'Gorra', 1000, 'USD', 'Ropa', null, v_opts,
      null, true, null, v_row.updated_at, false, null, '{"S":2,"M":0,"L":0}'::jsonb, false);
    select updated_at into v_upd from public.catalog_items where tenant_id = v_t and sku = 'OS4';
    v_json := public.save_catalog_item(v_t, 'OS4', 'Gorra', 1000, 'USD', 'Ropa', null, v_opts,
      null, true, null, v_upd, true, null, null, true);
    select stock, option_stock, updated_at into v_row from public.catalog_items where tenant_id = v_t and sku = 'OS4';
    v_res := v_res || format('; sin control: %s stock=%s mapa=%s', v_json ->> 'status', v_row.stock, v_row.option_stock);
    if not (v_json ->> 'status' = 'saved' and v_row.stock is null and v_row.option_stock is null) then
      raise exception '%', v_res;
    end if;
    perform public.save_catalog_item(v_t, 'OS4', 'Gorra', 1000, 'USD', 'Ropa', null, v_opts,
      null, true, null, v_row.updated_at, false, null, '{"S":2,"M":0,"L":0}'::jsonb, false);
    select updated_at into v_upd from public.catalog_items where tenant_id = v_t and sku = 'OS4';
    v_err := null;
    begin
      perform public.save_catalog_item(v_t, 'OS4', 'Gorra', 1000, 'USD', 'Ropa', null, v_opts,
        null, true, null, v_upd, false, null, null, true);
    exception when others then v_err := sqlerrm;
    end;
    insert into os_results values ('OS4',
      v_err = 'save_catalog_item: clearing option stock needs a stock',
      v_res || format('; sin cantidad: %s', v_err));
  exception when others then
    insert into os_results values ('OS4', false, 'error: ' || sqlerrm);
  end;

  -- OS5: confirmar baja solo la talla pedida (dos líneas de S se suman); repetir no toca nada.
  begin
    perform public.save_catalog_item(v_t, 'OS5', 'Camisa', 1000, 'USD', 'Ropa', null, v_opts,
      null, true, null, null, false, null, '{"S":3,"M":2,"L":0}'::jsonb, false);
    perform public.create_order(v_t, 'PED-OS000005', '593990000005', 'Ana', 'pickup', null, 3000, 'web',
      '[{"sku":"OS5","qty":1,"unit_price_minor":1000,"options":{"opcion":"S"}},
        {"sku":"OS5","qty":1,"unit_price_minor":1000,"options":{"opcion":"M"}},
        {"sku":"OS5","qty":1,"unit_price_minor":1000,"options":{"opcion":"S"}}]');
    v_json := public.confirm_order(v_t, 'PED-OS000005');
    select stock, option_stock into v_row from public.catalog_items where tenant_id = v_t and sku = 'OS5';
    v_res := format('1ª=%s stock=%s mapa=%s', v_json, v_row.stock, v_row.option_stock);
    v_json2 := public.confirm_order(v_t, 'PED-OS000005');
    select stock, option_stock into v_row from public.catalog_items where tenant_id = v_t and sku = 'OS5';
    insert into os_results values ('OS5',
      v_json ->> 'status' = 'confirmed' and v_json -> 'short' = '[]'::jsonb
        and v_json2 ->> 'status' = 'already_confirmed'
        and v_row.stock = 2 and v_row.option_stock = '{"S":1,"M":1,"L":0}'::jsonb,
      v_res || format('; 2ª=%s stock=%s mapa=%s', v_json2 ->> 'status', v_row.stock, v_row.option_stock));
  exception when others then
    insert into os_results values ('OS5', false, 'error: ' || sqlerrm);
  end;

  -- OS6: falta por talla, forzado, talla que no existe y línea sin talla.
  begin
    perform public.save_catalog_item(v_t, 'OS6', 'Falda', 1000, 'USD', 'Ropa', null,
      '{"Opciones":["S","M"]}'::jsonb, null, true, null, null, false, null, '{"S":1,"M":2}'::jsonb, false);
    perform public.create_order(v_t, 'PED-OS00006A', '593990000006', 'Ana', 'pickup', null, 3000, 'web',
      '[{"sku":"OS6","qty":3,"unit_price_minor":1000,"options":{"opcion":"M"}}]');
    v_json := public.confirm_order(v_t, 'PED-OS00006A');
    select stock, option_stock into v_row from public.catalog_items where tenant_id = v_t and sku = 'OS6';
    v_res := format('falta=%s mapa=%s', v_json, v_row.option_stock);
    if not (v_json ->> 'status' = 'short'
            and v_json -> 'short' = jsonb_build_array(jsonb_build_object(
              'sku', 'OS6', 'name', 'Falda', 'qty', 3, 'stock', 2, 'option', 'M'))
            and v_row.option_stock = '{"S":1,"M":2}'::jsonb and v_row.stock = 3) then
      raise exception '%', v_res;
    end if;
    v_json := public.confirm_order(v_t, 'PED-OS00006A', true);
    select stock, option_stock into v_row from public.catalog_items where tenant_id = v_t and sku = 'OS6';
    v_res := v_res || format('; forzado=%s stock=%s mapa=%s', v_json ->> 'status', v_row.stock, v_row.option_stock);
    if not (v_json ->> 'status' = 'confirmed' and v_row.stock = 1
            and v_row.option_stock = '{"S":1,"M":0}'::jsonb) then
      raise exception '%', v_res;
    end if;
    perform public.create_order(v_t, 'PED-OS00006B', '593990000006', 'Ana', 'pickup', null, 1000, 'web',
      '[{"sku":"OS6","qty":1,"unit_price_minor":1000,"options":{"opcion":"XL"}}]');
    v_json := public.confirm_order(v_t, 'PED-OS00006B');
    v_json2 := public.confirm_order(v_t, 'PED-OS00006B', true);
    select stock, option_stock into v_row from public.catalog_items where tenant_id = v_t and sku = 'OS6';
    v_res := v_res || format('; XL=%s forzado=%s mapa=%s', v_json, v_json2 ->> 'status', v_row.option_stock);
    if not (v_json -> 'short' = jsonb_build_array(jsonb_build_object(
              'sku', 'OS6', 'name', 'Falda', 'qty', 1, 'stock', 0, 'option', 'XL'))
            and v_json2 ->> 'status' = 'confirmed'
            and v_row.option_stock = '{"S":1,"M":0}'::jsonb and v_row.stock = 1) then
      raise exception '%', v_res;
    end if;
    perform public.create_order(v_t, 'PED-OS00006C', '593990000006', 'Ana', 'pickup', null, 1000, 'web',
      '[{"sku":"OS6","qty":1,"unit_price_minor":1000}]');
    v_json := public.confirm_order(v_t, 'PED-OS00006C');
    insert into os_results values ('OS6',
      v_json -> 'short' = jsonb_build_array(jsonb_build_object(
        'sku', 'OS6', 'name', 'Falda', 'qty', 1, 'stock', 0, 'option', '')),
      v_res || format('; sin talla=%s', v_json));
  exception when others then
    insert into os_results values ('OS6', false, 'error: ' || sqlerrm);
  end;

  -- OS7: confirmar hasta agotar todas las tallas desactiva el producto.
  begin
    perform public.save_catalog_item(v_t, 'OS7', 'Short', 1000, 'USD', 'Ropa', null,
      '{"Opciones":["S","M"]}'::jsonb, null, true, null, null, false, null, '{"S":1,"M":1}'::jsonb, false);
    perform public.create_order(v_t, 'PED-OS000007', '593990000007', 'Ana', 'pickup', null, 2000, 'web',
      '[{"sku":"OS7","qty":1,"unit_price_minor":1000,"options":{"opcion":"S"}},
        {"sku":"OS7","qty":1,"unit_price_minor":1000,"options":{"opcion":"M"}}]');
    v_json := public.confirm_order(v_t, 'PED-OS000007');
    select stock, active, option_stock into v_row from public.catalog_items where tenant_id = v_t and sku = 'OS7';
    insert into os_results values ('OS7',
      v_json ->> 'status' = 'confirmed' and v_row.stock = 0 and v_row.active is false,
      format('json=%s fila=%s', v_json, to_jsonb(v_row)));
  exception when others then
    insert into os_results values ('OS7', false, 'error: ' || sqlerrm);
  end;

  -- OS8: panel_changed_at marca cuando una talla llega a 0 o vuelve, no al bajar de 3 a 2.
  begin
    insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, options, option_stock)
    values (v_t, 'OS8', 'Vestido', 1000, 'USD', '{"Opciones":["S","M"]}', '{"S":3,"M":1}');
    insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, options, stock)
    values (v_t, 'OS8-T', 'Total', 1000, 'USD', '{"Opciones":["S","M"]}', 5);
    update public.tenants set panel_changed_at = null where id = v_t;
    update public.catalog_items set option_stock = '{"S":2,"M":1}' where tenant_id = v_t and sku = 'OS8';
    select panel_changed_at into v_mark from public.tenants where id = v_t;
    update public.catalog_items set option_stock = '{"S":2,"M":0}' where tenant_id = v_t and sku = 'OS8';
    select panel_changed_at into v_mark2 from public.tenants where id = v_t;
    update public.tenants set panel_changed_at = null where id = v_t;
    update public.catalog_items set option_stock = '{"S":2,"M":4}' where tenant_id = v_t and sku = 'OS8';
    select panel_changed_at into v_mark3 from public.tenants where id = v_t;
    update public.tenants set panel_changed_at = null where id = v_t;
    update public.catalog_items set option_stock = '{"S":2,"M":1}' where tenant_id = v_t and sku = 'OS8-T';
    select panel_changed_at into v_upd from public.tenants where id = v_t;
    insert into os_results values ('OS8',
      v_mark is null and v_mark2 is not null and v_mark3 is not null and v_upd is null,
      format('3→2=%s 1→0=%s 0→4=%s activar=%s', v_mark, v_mark2, v_mark3, v_upd));
  exception when others then
    insert into os_results values ('OS8', false, 'error: ' || sqlerrm);
  end;

  -- OS9: la tienda ve solo qué tallas están agotadas, nunca cuántas quedan.
  begin
    insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, options, option_stock)
    values (v_t, 'OS9', 'Blusa', 1000, 'USD', v_opts, '{"S":3,"M":2,"L":0}');
    insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, options, stock)
    values (v_t, 'OS9-T', 'Total', 1000, 'USD', v_opts, 4);
    perform set_config('request.jwt.claim.role', 'anon', true);
    select sold_out_options into v_row from public.panel_store_catalog(v_t) where sku = 'OS9';
    v_res := format('OS9=%s', v_row.sold_out_options);
    if v_row.sold_out_options is distinct from array['L'] then raise exception '%', v_res; end if;
    select sold_out_options into v_row from public.panel_store_catalog(v_t) where sku = 'OS9-T';
    v_res := v_res || format(' total=%s', v_row.sold_out_options);
    perform set_config('request.jwt.claim.role', 'service_role', true);
    insert into os_results values ('OS9',
      v_row.sold_out_options is null
        and position('option_stock' in pg_get_function_result('public.panel_store_catalog(uuid)'::regprocedure)) = 0,
      v_res || format(' columnas=%s',
        pg_get_function_result('public.panel_store_catalog(uuid)'::regprocedure)));
  exception when others then
    perform set_config('request.jwt.claim.role', 'service_role', true);
    insert into os_results values ('OS9', false, 'error: ' || sqlerrm);
  end;

  -- OS10: permisos.
  begin
    v_sig := 'public.save_catalog_item(uuid, text, text, integer, text, text, text, jsonb, text, boolean, integer, timestamptz, boolean, jsonb, jsonb, boolean, integer, integer, jsonb)';
    insert into os_results values ('OS10',
      to_regprocedure('public.save_catalog_item(uuid, text, text, integer, text, text, text, jsonb, text, boolean, integer, timestamptz, boolean, jsonb)') is null
        and not has_function_privilege('anon', v_sig, 'execute')
        and not has_function_privilege('authenticated', v_sig, 'execute')
        and has_function_privilege('service_role', v_sig, 'execute')
        and not has_function_privilege('anon', 'public.catalog_option_stock_valid(jsonb)', 'execute')
        and not has_function_privilege('authenticated', 'public.catalog_option_stock_valid(jsonb)', 'execute')
        and not has_function_privilege('anon', 'public.catalog_option_values(jsonb)', 'execute')
        and not has_function_privilege('anon', 'public.catalog_sold_out_options(jsonb)', 'execute')
        and not has_function_privilege('anon', 'public.order_line_option(jsonb, jsonb)', 'execute')
        and not has_function_privilege('authenticated', 'public.order_line_option(jsonb, jsonb)', 'execute'),
      'permisos de ejecución');
  exception when others then
    insert into os_results values ('OS10', false, 'error: ' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from os_results order by test_id;

rollback;
