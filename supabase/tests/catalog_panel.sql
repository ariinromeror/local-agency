-- =============================================================================
-- Propósito: pruebas de la migración del catálogo del panel (catalog_panel):
--   columnas description y category, bucket público catalog-photos, tenants.publish_started_at,
--   next_catalog_sku (SKU automático por categoría) y save_catalog_item (alta y edición con
--   comparación de updated_at, sin pisar el stock).
-- Cómo ejecutar: SQL Editor del proyecto de desarrollo, node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test catalog_panel
-- Resultado esperado: todas las filas de cp_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: crea negocios efímeros y los deshace al final. No deja
-- nada persistente.
-- =============================================================================

begin;

create temporary table cp_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_ok     uuid := 'f1000000-0000-4000-8000-000000000001';
  v_other  uuid := 'f1000000-0000-4000-8000-000000000002';
  v_now    timestamptz := timezone('utc', now());
  v_a      text;
  v_b      text;
  v_c      text;
  v_json   jsonb;
  v_json2  jsonb;
  v_row    record;
  v_row2   record;
  v_cnt    bigint;
  v_err    text;
  v_err2   text;
  v_old    timestamptz := timestamptz '2020-01-01 00:00:00+00';
begin
  insert into public.tenants (id, slug, name, country_code, status, paid_until)
  values
    (v_ok,    'cp-ok',    'Cp ok',    'EC', 'active', v_now + interval '10 days'),
    (v_other, 'cp-other', 'Cp other', 'EC', 'active', v_now + interval '10 days');

  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- CP1: SKU siguiente por categoría (usa el número más alto, no la cuenta); otra categoría y
  -- otro negocio no cuentan.
  begin
    v_a := public.next_catalog_sku(v_ok, 'Ropa');
    insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, category)
    values (v_ok, 'ROPA-001', 'Camisa', 1000, 'USD', 'Ropa'),
           (v_ok, 'ROPA-002', 'Falda', 1000, 'USD', 'Ropa');
    v_b := public.next_catalog_sku(v_ok, 'Ropa');
    insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, category)
    values (v_ok, 'ROPA-009', 'Abrigo', 1000, 'USD', 'Ropa');
    v_c := public.next_catalog_sku(v_ok, 'Ropa');
    insert into cp_results values ('CP1',
      v_a = 'ROPA-001' and v_b = 'ROPA-003' and v_c = 'ROPA-010'
        and public.next_catalog_sku(v_ok, 'Pan') = 'PAN-001'
        and public.next_catalog_sku(v_other, 'Ropa') = 'ROPA-001',
      format('vacío=%s; con 001 y 002=%s; con 009=%s', v_a, v_b, v_c));
  exception when others then
    insert into cp_results values ('CP1', false, 'error: ' || sqlerrm);
  end;

  -- CP2: alta con SKU libre → saved; el mismo SKU otra vez sin updated_at esperado → sku_in_use
  -- y la fila no cambia.
  begin
    v_json := public.save_catalog_item(v_ok, 'PAN-050', 'Pan de yuca', 250, 'USD', 'Pan',
      'Recién hecho', '{"tamaño":["chico"]}'::jsonb, 'https://x.invalid/a.jpg', true, 10, null);
    v_json2 := public.save_catalog_item(v_ok, 'PAN-050', 'Otro nombre', 999, 'USD', 'Pan',
      null, '{}'::jsonb, 'https://x.invalid/b.jpg', true, 1, null);
    select * into v_row from public.catalog_items where tenant_id = v_ok and sku = 'PAN-050';
    insert into cp_results values ('CP2',
      v_json ->> 'status' = 'saved' and v_json ->> 'sku' = 'PAN-050'
        and v_json2 ->> 'status' = 'sku_in_use'
        and v_row.name = 'Pan de yuca' and v_row.price_minor = 250 and v_row.stock = 10
        and v_row.description = 'Recién hecho' and v_row.category = 'Pan',
      format('alta=%s; repetido=%s; nombre=%s precio=%s stock=%s', v_json, v_json2,
        v_row.name, v_row.price_minor, v_row.stock));
  exception when others then
    insert into cp_results values ('CP2', false, 'error: ' || sqlerrm);
  end;

  -- CP3: edición con updated_at viejo → changed y la fila no cambia; con el vigente → saved.
  begin
    v_json := public.save_catalog_item(v_ok, 'PAN-050', 'Cambio viejo', 300, 'USD', 'Pan',
      null, '{}'::jsonb, 'https://x.invalid/a.jpg', true, null, v_old);
    select * into v_row from public.catalog_items where tenant_id = v_ok and sku = 'PAN-050';
    v_json2 := public.save_catalog_item(v_ok, 'PAN-050', 'Cambio bueno', 300, 'USD', 'Pan',
      'Nueva descripción', '{}'::jsonb, 'https://x.invalid/a.jpg', true, null, v_row.updated_at);
    select * into v_row2 from public.catalog_items where tenant_id = v_ok and sku = 'PAN-050';
    insert into cp_results values ('CP3',
      v_json ->> 'status' = 'changed' and v_row.name = 'Pan de yuca' and v_row.price_minor = 250
        and v_json2 ->> 'status' = 'saved' and v_row2.name = 'Cambio bueno'
        and v_row2.price_minor = 300 and v_row2.updated_at > v_row.updated_at,
      format('viejo=%s (nombre %s); vigente=%s (nombre %s)', v_json ->> 'status', v_row.name,
        v_json2 ->> 'status', v_row2.name));
  exception when others then
    insert into cp_results values ('CP3', false, 'error: ' || sqlerrm);
  end;

  -- CP4: p_stock nulo en una edición no toca el stock (aunque un pedido lo haya bajado en
  -- medio); un número lo cambia; p_clear_stock lo deja sin control; 0 desactiva el producto.
  begin
    update public.catalog_items set stock = 4 where tenant_id = v_ok and sku = 'PAN-050';
    select updated_at into v_row from public.catalog_items where tenant_id = v_ok and sku = 'PAN-050';
    perform public.save_catalog_item(v_ok, 'PAN-050', 'Pan de yuca', 300, 'USD', 'Pan',
      null, '{}'::jsonb, 'https://x.invalid/a.jpg', true, null, v_row.updated_at);
    select stock into v_cnt from public.catalog_items where tenant_id = v_ok and sku = 'PAN-050';
    select updated_at into v_row from public.catalog_items where tenant_id = v_ok and sku = 'PAN-050';
    perform public.save_catalog_item(v_ok, 'PAN-050', 'Pan de yuca', 300, 'USD', 'Pan',
      null, '{}'::jsonb, 'https://x.invalid/a.jpg', true, 7, v_row.updated_at);
    select * into v_row from public.catalog_items where tenant_id = v_ok and sku = 'PAN-050';
    perform public.save_catalog_item(v_ok, 'PAN-050', 'Pan de yuca', 300, 'USD', 'Pan',
      null, '{}'::jsonb, 'https://x.invalid/a.jpg', true, null, v_row.updated_at, true);
    select * into v_row2 from public.catalog_items where tenant_id = v_ok and sku = 'PAN-050';
    perform public.save_catalog_item(v_ok, 'PAN-050', 'Pan de yuca', 300, 'USD', 'Pan',
      null, '{}'::jsonb, 'https://x.invalid/a.jpg', true, 0, v_row2.updated_at);
    select active into v_a from public.catalog_items where tenant_id = v_ok and sku = 'PAN-050';
    insert into cp_results values ('CP4',
      v_cnt = 4 and v_row.stock = 7 and v_row2.stock is null and v_a = 'false',
      format('sin tocar=%s; con 7=%s; sin control=%s; con 0 activo=%s', v_cnt, v_row.stock,
        coalesce(v_row2.stock::text, 'null'), v_a));
  exception when others then
    insert into cp_results values ('CP4', false, 'error: ' || sqlerrm);
  end;

  -- CP5: la categoría es libre (hasta 40 letras, sin espacios sobrantes): «Otra» se acepta en la
  -- tabla y en la función; una de 41 letras se rechaza en las dos.
  begin
    begin
      insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, category)
      values (v_ok, 'X-1', 'Raro', 100, 'USD', 'Otra');
      v_err := 'tabla acepta';
    exception when check_violation then v_err := 'tabla rechaza'; end;
    begin
      perform public.save_catalog_item(v_ok, 'X-2', 'Raro', 100, 'USD', 'Otra', null,
        '{}'::jsonb, 'https://x.invalid/a.jpg', true, null, null);
      v_err2 := 'función acepta';
    exception when others then v_err2 := 'función rechaza'; end;
    select count(*) into v_cnt from public.catalog_items where tenant_id = v_ok and sku in ('X-1', 'X-2');
    v_a := 'tabla acepta';
    begin
      insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, category)
      values (v_ok, 'X-3', 'Largo', 100, 'USD', repeat('a', 41));
      v_a := 'tabla acepta 41';
    exception when check_violation then v_a := 'tabla rechaza 41'; end;
    begin
      perform public.save_catalog_item(v_ok, 'X-4', 'Largo', 100, 'USD', repeat('a', 41), null,
        '{}'::jsonb, 'https://x.invalid/a.jpg', true, null, null);
      v_b := 'función acepta 41';
    exception when others then v_b := 'función rechaza 41'; end;
    insert into cp_results values ('CP5',
      v_err = 'tabla acepta' and v_err2 = 'función acepta' and v_cnt = 2
        and v_a = 'tabla rechaza 41' and v_b = 'función rechaza 41',
      format('otra: %s / %s; filas=%s; 41 letras: %s / %s', v_err, v_err2, v_cnt, v_a, v_b));
  exception when others then
    insert into cp_results values ('CP5', false, 'error: ' || sqlerrm);
  end;

  -- CP6: dos altas seguidas sin SKU (el SKU se genera dentro de la misma función, con el negocio
  -- bloqueado) dan números distintos; un SKU escrito a mano que ya ocupa el 001 se salta.
  begin
    insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, category)
    values (v_ok, 'OTRO-001', 'A mano', 100, 'USD', 'Otros');
    v_json  := public.save_catalog_item(v_ok, null, 'Uno', 100, 'USD', 'Otros', null,
      '{}'::jsonb, 'https://x.invalid/a.jpg', true, null, null);
    v_json2 := public.save_catalog_item(v_ok, '', 'Dos', 100, 'USD', 'Otros', null,
      '{}'::jsonb, 'https://x.invalid/a.jpg', true, null, null);
    select count(*) into v_cnt from public.catalog_items
      where tenant_id = v_ok and sku in ('OTRO-002', 'OTRO-003');
    insert into cp_results values ('CP6',
      v_json ->> 'status' = 'saved' and v_json ->> 'sku' = 'OTRO-002'
        and v_json2 ->> 'sku' = 'OTRO-003' and v_cnt = 2
        and public.next_catalog_sku(v_ok, 'Otros') = 'OTRO-004',
      format('primero=%s; segundo=%s; filas=%s', v_json ->> 'sku', v_json2 ->> 'sku', v_cnt));
  exception when others then
    insert into cp_results values ('CP6', false, 'error: ' || sqlerrm);
  end;

  -- CP7: un usuario autenticado no puede ejecutar ninguna de las dos funciones.
  begin
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    begin
      perform public.next_catalog_sku(v_ok, 'Pan');
      v_err := 'next_catalog_sku aceptó a authenticated';
    exception when others then v_err := sqlerrm; end;
    begin
      perform public.save_catalog_item(v_ok, 'PAN-077', 'Hack', 100, 'USD', 'Pan', null,
        '{}'::jsonb, 'https://x.invalid/a.jpg', true, null, null);
      v_err2 := 'save_catalog_item aceptó a authenticated';
    exception when others then v_err2 := sqlerrm; end;
    perform set_config('request.jwt.claim.role', 'service_role', true);
    insert into cp_results values ('CP7',
      v_err = 'next_catalog_sku: only service_role may execute'
        and v_err2 = 'save_catalog_item: only service_role may execute',
      format('next=%s; save=%s', v_err, v_err2));
  exception when others then
    perform set_config('request.jwt.claim.role', 'service_role', true);
    insert into cp_results values ('CP7', false, 'error: ' || sqlerrm);
  end;

  -- CP8: el bucket catalog-photos existe, es público y limita el tamaño a 300 KB.
  begin
    select * into v_row from storage.buckets where id = 'catalog-photos';
    insert into cp_results values ('CP8',
      v_row.id is not null and v_row.public is true and v_row.file_size_limit = 300 * 1024,
      format('existe=%s; público=%s; límite=%s', v_row.id is not null, v_row.public,
        v_row.file_size_limit));
  exception when others then
    insert into cp_results values ('CP8', false, 'error: ' || sqlerrm);
  end;

  -- CP9: tenants.publish_started_at existe y es null por defecto; editar un SKU que no existe
  -- responde not_found sin crear nada.
  begin
    select publish_started_at into v_row from public.tenants where id = v_ok;
    v_json := public.save_catalog_item(v_ok, 'NOEXISTE-1', 'Nada', 100, 'USD', 'Pan', null,
      '{}'::jsonb, 'https://x.invalid/a.jpg', true, null, v_now);
    select count(*) into v_cnt from public.catalog_items where tenant_id = v_ok and sku = 'NOEXISTE-1';
    insert into cp_results values ('CP9',
      v_row.publish_started_at is null and v_json ->> 'status' = 'not_found' and v_cnt = 0,
      format('publish_started_at=%s; editar inexistente=%s; filas=%s',
        coalesce(v_row.publish_started_at::text, 'null'), v_json ->> 'status', v_cnt));
  exception when others then
    insert into cp_results values ('CP9', false, 'error: ' || sqlerrm);
  end;

  -- CP10: aislamiento: editar con el SKU de otro negocio no toca ese producto.
  begin
    insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, category)
    values (v_other, 'PAN-900', 'Del otro', 500, 'USD', 'Pan');
    select updated_at into v_row from public.catalog_items where tenant_id = v_other and sku = 'PAN-900';
    v_json := public.save_catalog_item(v_ok, 'PAN-900', 'Robado', 1, 'USD', 'Pan', null,
      '{}'::jsonb, 'https://x.invalid/a.jpg', true, null, v_row.updated_at);
    select name, price_minor into v_row2 from public.catalog_items where tenant_id = v_other and sku = 'PAN-900';
    insert into cp_results values ('CP10',
      v_json ->> 'status' = 'not_found' and v_row2.name = 'Del otro' and v_row2.price_minor = 500,
      format('estado=%s; nombre=%s; precio=%s', v_json ->> 'status', v_row2.name, v_row2.price_minor));
  exception when others then
    insert into cp_results values ('CP10', false, 'error: ' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from cp_results order by length(test_id), test_id;

rollback;
