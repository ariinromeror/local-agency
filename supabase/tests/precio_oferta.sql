-- =============================================================================
-- Propósito: pruebas de la migración 20261122120000 (precio de oferta): catalog_items.sale_price_minor
--   (menor que el precio normal), save_catalog_item con p_sale_price_minor, panel_store_catalog que
--   lo devuelve, «cambios sin publicar» al cambiar la oferta e import_catalog_items que la conserva.
-- Cómo ejecutar: SQL Editor del proyecto de desarrollo, node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test precio_oferta
-- Resultado esperado: todas las filas de po_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: crea un negocio efímero y lo deshace al final.
-- =============================================================================

begin;

create temporary table po_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_t      uuid := 'f4000000-0000-4000-8000-000000000001';
  v_now    timestamptz := timezone('utc', now());
  v_json   jsonb;
  v_out    jsonb;
  v_row    record;
  v_upd    timestamptz;
  v_mark   timestamptz;
  v_bad    integer;
  v_sig    text;
begin
  insert into public.tenants (id, slug, name, country_code, status, paid_until, catalog_source)
  values (v_t, 'po-t', 'Po t', 'EC', 'active', v_now + interval '10 days', 'panel');

  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- PO1: guardar con oferta 1500 sobre 2000 deja la oferta en la fila.
  begin
    v_json := public.save_catalog_item(v_t, 'PO1', 'Vestido', 2000, 'USD', 'Ropa', null, '{}'::jsonb,
      null, true, null, null, false, null, null, false, 1500);
    select price_minor, sale_price_minor into v_row from public.catalog_items where tenant_id = v_t and sku = 'PO1';
    insert into po_results values ('PO1',
      v_json ->> 'status' = 'saved' and v_row.price_minor = 2000 and v_row.sale_price_minor = 1500,
      format('json=%s fila=%s', v_json, to_jsonb(v_row)));
  exception when others then
    insert into po_results values ('PO1', false, 'error: ' || sqlerrm);
  end;

  -- PO2: una oferta igual o mayor que el precio normal (o cero) la rechaza el check.
  begin
    v_bad := 0;
    begin
      perform public.save_catalog_item(v_t, 'PO2-A', 'Igual', 2000, 'USD', 'Ropa', null, '{}'::jsonb,
        null, true, null, null, false, null, null, false, 2000);
    exception when check_violation then v_bad := v_bad + 1; end;
    begin
      perform public.save_catalog_item(v_t, 'PO2-B', 'Mayor', 2000, 'USD', 'Ropa', null, '{}'::jsonb,
        null, true, null, null, false, null, null, false, 2500);
    exception when check_violation then v_bad := v_bad + 1; end;
    begin
      perform public.save_catalog_item(v_t, 'PO2-C', 'Cero', 2000, 'USD', 'Ropa', null, '{}'::jsonb,
        null, true, null, null, false, null, null, false, 0);
    exception when check_violation then v_bad := v_bad + 1; end;
    -- También al editar un producto que ya tiene oferta y le subes la oferta sobre el precio.
    select updated_at into v_upd from public.catalog_items where tenant_id = v_t and sku = 'PO1';
    begin
      perform public.save_catalog_item(v_t, 'PO1', 'Vestido', 2000, 'USD', 'Ropa', null, '{}'::jsonb,
        null, true, null, v_upd, false, null, null, false, 2000);
    exception when check_violation then v_bad := v_bad + 1; end;
    select sale_price_minor into v_row from public.catalog_items where tenant_id = v_t and sku = 'PO1';
    insert into po_results values ('PO2',
      v_bad = 4 and v_row.sale_price_minor = 1500
        and not exists (select 1 from public.catalog_items where tenant_id = v_t and sku like 'PO2-%'),
      format('rechazos=%s de 4; oferta de PO1=%s', v_bad, v_row.sale_price_minor));
  exception when others then
    insert into po_results values ('PO2', false, 'error: ' || sqlerrm);
  end;

  -- PO3: editar mandando null borra la oferta; una llamada vieja (16 argumentos) también.
  begin
    select updated_at into v_upd from public.catalog_items where tenant_id = v_t and sku = 'PO1';
    v_json := public.save_catalog_item(v_t, 'PO1', 'Vestido', 2000, 'USD', 'Ropa', null, '{}'::jsonb,
      null, true, null, v_upd, false, null, null, false, null);
    select sale_price_minor, updated_at into v_row from public.catalog_items where tenant_id = v_t and sku = 'PO1';
    insert into po_results values ('PO3',
      v_json ->> 'status' = 'saved' and v_row.sale_price_minor is null,
      format('json=%s oferta=%s', v_json, v_row.sale_price_minor));
  exception when others then
    insert into po_results values ('PO3', false, 'error: ' || sqlerrm);
  end;

  -- PO4: panel_store_catalog devuelve sale_price_minor (y nada más cambió de sitio).
  begin
    perform public.save_catalog_item(v_t, 'PO4', 'Falda', 3000, 'USD', 'Ropa', null, '{}'::jsonb,
      null, true, null, null, false, null, null, false, 2400);
    select sale_price_minor, price_minor into v_row from public.panel_store_catalog(v_t) where sku = 'PO4';
    insert into po_results values ('PO4',
      v_row.sale_price_minor = 2400 and v_row.price_minor = 3000
        and (select sale_price_minor from public.panel_store_catalog(v_t) where sku = 'PO1') is null,
      format('fila=%s', to_jsonb(v_row)));
  exception when others then
    insert into po_results values ('PO4', false, 'error: ' || sqlerrm);
  end;

  -- PO5: importar el mismo SKU conserva la oferta del producto (no toca esa columna).
  begin
    v_out := public.import_catalog_items(v_t,
      '[{"sku":"PO4","name":"Falda larga","price_minor":3000,"category":"Ropa","image_urls":["https://x/p.jpg"],"stock":4}]'::jsonb,
      false);
    select name, sale_price_minor into v_row from public.catalog_items where tenant_id = v_t and sku = 'PO4';
    insert into po_results values ('PO5',
      v_out ->> 'status' = 'ok' and v_row.name = 'Falda larga' and v_row.sale_price_minor = 2400,
      format('salida=%s fila=%s', v_out, to_jsonb(v_row)));
  exception when others then
    insert into po_results values ('PO5', false, 'error: ' || sqlerrm);
  end;

  -- PO6: cambiar solo la oferta cuenta como «cambio sin publicar»; guardar lo mismo, no.
  begin
    update public.tenants set panel_changed_at = null where id = v_t;
    select updated_at into v_upd from public.catalog_items where tenant_id = v_t and sku = 'PO4';
    perform public.save_catalog_item(v_t, 'PO4', 'Falda larga', 3000, 'USD', 'Ropa', null, '{}'::jsonb,
      null, true, 4, v_upd, false, '["https://x/p.jpg"]'::jsonb, null, false, 2400);
    select panel_changed_at into v_mark from public.tenants where id = v_t;
    if v_mark is not null then raise exception 'lo mismo marcó cambios'; end if;
    select updated_at into v_upd from public.catalog_items where tenant_id = v_t and sku = 'PO4';
    perform public.save_catalog_item(v_t, 'PO4', 'Falda larga', 3000, 'USD', 'Ropa', null, '{}'::jsonb,
      null, true, 4, v_upd, false, '["https://x/p.jpg"]'::jsonb, null, false, 2000);
    select panel_changed_at into v_mark from public.tenants where id = v_t;
    insert into po_results values ('PO6', v_mark is not null, format('marca=%s', v_mark));
  exception when others then
    insert into po_results values ('PO6', false, 'error: ' || sqlerrm);
  end;

  -- PO7: permisos de la función nueva y de la lectura pública.
  begin
    v_sig := 'public.save_catalog_item(uuid, text, text, integer, text, text, text, jsonb, text, boolean, integer, timestamptz, boolean, jsonb, jsonb, boolean, integer, integer, jsonb)';
    insert into po_results values ('PO7',
      to_regprocedure('public.save_catalog_item(uuid, text, text, integer, text, text, text, jsonb, text, boolean, integer, timestamptz, boolean, jsonb, jsonb, boolean)') is null
        and not has_function_privilege('anon', v_sig, 'execute')
        and not has_function_privilege('authenticated', v_sig, 'execute')
        and has_function_privilege('service_role', v_sig, 'execute')
        and has_function_privilege('anon', 'public.panel_store_catalog(uuid)', 'execute'),
      'permisos de ejecución');
  exception when others then
    insert into po_results values ('PO7', false, 'error: ' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from po_results order by test_id;

rollback;
