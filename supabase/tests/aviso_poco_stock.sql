-- =============================================================================
-- Propósito: pruebas de la migración 20261124120000 (aviso de poco stock):
--   catalog_items.low_stock_alert (entero de 1 a 1000000, null = sin aviso), save_catalog_item con
--   p_low_stock_alert, y que la tienda (panel_store_catalog) nunca lo recibe.
-- Cómo ejecutar: SQL Editor del proyecto de desarrollo, node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test aviso_poco_stock
-- Resultado esperado: todas las filas de ls_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: crea un negocio efímero y lo deshace al final.
-- =============================================================================

begin;

create temporary table ls_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_t     uuid := 'f5000000-0000-4000-8000-000000000001';
  v_now   timestamptz := timezone('utc', now());
  v_json  jsonb;
  v_row   record;
  v_upd   timestamptz;
  v_bad   integer;
  v_mark  timestamptz;
  v_sig   text;
begin
  insert into public.tenants (id, slug, name, country_code, status, paid_until, catalog_source)
  values (v_t, 'ls-t', 'Ls t', 'EC', 'active', v_now + interval '10 days', 'panel');

  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- LS1: guardar con aviso 3 deja el 3 en la fila.
  begin
    v_json := public.save_catalog_item(v_t, 'LS1', 'Jean', 2000, 'USD', 'Ropa', null, '{}'::jsonb,
      null, true, 10, null, false, null, null, false, null, 3);
    select low_stock_alert into v_row from public.catalog_items where tenant_id = v_t and sku = 'LS1';
    insert into ls_results values ('LS1',
      v_json ->> 'status' = 'saved' and v_row.low_stock_alert = 3,
      format('json=%s aviso=%s', v_json, v_row.low_stock_alert));
  exception when others then
    insert into ls_results values ('LS1', false, 'error: ' || sqlerrm);
  end;

  -- LS2: 0 o negativo o más del tope los rechaza el check, al crear y al editar.
  begin
    v_bad := 0;
    begin
      perform public.save_catalog_item(v_t, 'LS2-A', 'Cero', 2000, 'USD', 'Ropa', null, '{}'::jsonb,
        null, true, 10, null, false, null, null, false, null, 0);
    exception when check_violation then v_bad := v_bad + 1; end;
    begin
      perform public.save_catalog_item(v_t, 'LS2-B', 'Menos', 2000, 'USD', 'Ropa', null, '{}'::jsonb,
        null, true, 10, null, false, null, null, false, null, -1);
    exception when check_violation then v_bad := v_bad + 1; end;
    begin
      perform public.save_catalog_item(v_t, 'LS2-C', 'Mucho', 2000, 'USD', 'Ropa', null, '{}'::jsonb,
        null, true, 10, null, false, null, null, false, null, 1000001);
    exception when check_violation then v_bad := v_bad + 1; end;
    select updated_at into v_upd from public.catalog_items where tenant_id = v_t and sku = 'LS1';
    begin
      perform public.save_catalog_item(v_t, 'LS1', 'Jean', 2000, 'USD', 'Ropa', null, '{}'::jsonb,
        null, true, 10, v_upd, false, null, null, false, null, 0);
    exception when check_violation then v_bad := v_bad + 1; end;
    select low_stock_alert into v_row from public.catalog_items where tenant_id = v_t and sku = 'LS1';
    insert into ls_results values ('LS2',
      v_bad = 4 and v_row.low_stock_alert = 3
        and not exists (select 1 from public.catalog_items where tenant_id = v_t and sku like 'LS2-%'),
      format('rechazos=%s de 4; aviso de LS1=%s', v_bad, v_row.low_stock_alert));
  exception when others then
    insert into ls_results values ('LS2', false, 'error: ' || sqlerrm);
  end;

  -- LS3: editar mandando null borra el aviso; una llamada de 17 argumentos también.
  begin
    select updated_at into v_upd from public.catalog_items where tenant_id = v_t and sku = 'LS1';
    v_json := public.save_catalog_item(v_t, 'LS1', 'Jean', 2000, 'USD', 'Ropa', null, '{}'::jsonb,
      null, true, 10, v_upd, false, null, null, false, null, null);
    select low_stock_alert into v_row from public.catalog_items where tenant_id = v_t and sku = 'LS1';
    insert into ls_results values ('LS3',
      v_json ->> 'status' = 'saved' and v_row.low_stock_alert is null,
      format('json=%s aviso=%s', v_json, v_row.low_stock_alert));
  exception when others then
    insert into ls_results values ('LS3', false, 'error: ' || sqlerrm);
  end;

  -- LS4: la tienda no recibe el aviso (es solo para la dueña).
  begin
    perform public.save_catalog_item(v_t, 'LS4', 'Falda', 3000, 'USD', 'Ropa', null, '{}'::jsonb,
      null, true, 5, null, false, null, null, false, null, 2);
    select to_jsonb(c) as j into v_row from public.panel_store_catalog(v_t) as c where c.sku = 'LS4';
    insert into ls_results values ('LS4',
      v_row.j is not null and not (v_row.j ? 'low_stock_alert'),
      format('fila=%s', v_row.j));
  exception when others then
    insert into ls_results values ('LS4', false, 'error: ' || sqlerrm);
  end;

  -- LS5: cambiar solo el aviso NO cuenta como «cambio sin publicar» (la tienda no lo ve).
  begin
    update public.tenants set panel_changed_at = null where id = v_t;
    select updated_at into v_upd from public.catalog_items where tenant_id = v_t and sku = 'LS4';
    perform public.save_catalog_item(v_t, 'LS4', 'Falda', 3000, 'USD', 'Ropa', null, '{}'::jsonb,
      null, true, 5, v_upd, false, null, null, false, null, 4);
    select panel_changed_at into v_mark from public.tenants where id = v_t;
    select low_stock_alert into v_row from public.catalog_items where tenant_id = v_t and sku = 'LS4';
    insert into ls_results values ('LS5',
      v_mark is null and v_row.low_stock_alert = 4,
      format('marca=%s aviso=%s', v_mark, v_row.low_stock_alert));
  exception when others then
    insert into ls_results values ('LS5', false, 'error: ' || sqlerrm);
  end;

  -- LS6: permisos de la función nueva; la de 17 argumentos ya no existe.
  begin
    v_sig := 'public.save_catalog_item(uuid, text, text, integer, text, text, text, jsonb, text, boolean, integer, timestamptz, boolean, jsonb, jsonb, boolean, integer, integer, jsonb)';
    insert into ls_results values ('LS6',
      to_regprocedure('public.save_catalog_item(uuid, text, text, integer, text, text, text, jsonb, text, boolean, integer, timestamptz, boolean, jsonb, jsonb, boolean, integer)') is null
        and not has_function_privilege('anon', v_sig, 'execute')
        and not has_function_privilege('authenticated', v_sig, 'execute')
        and has_function_privilege('service_role', v_sig, 'execute'),
      'permisos de ejecución');
  exception when others then
    insert into ls_results values ('LS6', false, 'error: ' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from ls_results order by test_id;

rollback;
