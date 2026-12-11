-- =============================================================================
-- Propósito: pruebas de la migración 20261118120000 (B3, M2): import_catalog_items, la carga de
--   inventario del CRM: guarda todo o nada, actualiza por SKU, SKU automático, nunca borra ni
--   reactiva, reenviar lo mismo no cambia nada y «solo revisar» no escribe.
-- Cómo ejecutar: SQL Editor del proyecto de desarrollo, node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test import_catalog
-- Resultado esperado: todas las filas de ic_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: crea negocios efímeros y los deshace al final.
-- =============================================================================

begin;

create temporary table ic_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_t      uuid := 'f4000000-0000-4000-8000-000000000001';
  v_now    timestamptz := timezone('utc', now());
  v_rows   jsonb;
  v_out    jsonb;
  v_out2   jsonb;
  v_cnt    bigint;
  v_cnt2   bigint;
  v_upd    timestamptz;
  v_upd2   timestamptz;
  v_mark   timestamptz;
  v_row    record;
  v_err    text;
  v_n      integer;
  v_ok     boolean;
begin
  insert into public.tenants (id, slug, name, country_code, status, paid_until, catalog_source)
  values (v_t, 'ic-t', 'Ic t', 'EC', 'active', v_now + interval '10 days', 'panel');

  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- IC1: alta de dos filas, una con SKU y otra sin (SKU automático).
  begin
    v_rows := '[
      {"sku":"CAM-1","name":"Camisa","price_minor":1000,"category":"Ropa","options":{"Opciones":["S","M"]},"image_urls":["https://x/a.jpg"],"stock":null,"option_stock":{"S":3,"M":2}},
      {"sku":null,"name":"Gorra","price_minor":500,"category":"Ropa","image_urls":["https://x/b.jpg"],"stock":7}
    ]'::jsonb;
    v_out := public.import_catalog_items(v_t, v_rows, false);
    select count(*) into v_cnt from public.catalog_items where tenant_id = v_t;
    select stock, option_stock, currency into v_row from public.catalog_items where tenant_id = v_t and sku = 'CAM-1';
    insert into ic_results values ('IC1',
      v_out ->> 'status' = 'ok' and (v_out #>> '{counts,created}') = '2' and v_cnt = 2
        and v_out #>> '{rows,1,sku}' = 'ROPA-001' and v_out #>> '{rows,1,status}' = 'created'
        and v_row.stock = 5 and v_row.currency = 'USD',
      format('salida=%s filas=%s fila=%s', v_out, v_cnt, to_jsonb(v_row)));
  exception when others then
    insert into ic_results values ('IC1', false, 'error: ' || sqlerrm);
  end;

  -- IC2: reenviar lo mismo (con el SKU que ya recibió la segunda) no cambia nada.
  begin
    update public.tenants set panel_changed_at = null where id = v_t;
    select updated_at into v_upd from public.catalog_items where tenant_id = v_t and sku = 'CAM-1';
    v_rows := '[
      {"sku":"CAM-1","name":"Camisa","price_minor":1000,"category":"Ropa","options":{"Opciones":["S","M"]},"image_urls":["https://x/a.jpg"],"stock":null,"option_stock":{"S":3,"M":2}},
      {"sku":"ROPA-001","name":"Gorra","price_minor":500,"category":"Ropa","image_urls":["https://x/b.jpg"],"stock":7}
    ]'::jsonb;
    v_out := public.import_catalog_items(v_t, v_rows, false);
    select updated_at into v_upd2 from public.catalog_items where tenant_id = v_t and sku = 'CAM-1';
    select panel_changed_at into v_mark from public.tenants where id = v_t;
    insert into ic_results values ('IC2',
      (v_out #>> '{counts,unchanged}') = '2' and (v_out #>> '{counts,created}') = '0'
        and (v_out #>> '{counts,updated}') = '0' and v_upd = v_upd2 and v_mark is null,
      format('salida=%s mismo updated_at=%s marca=%s', v_out, v_upd = v_upd2, v_mark));
  exception when others then
    insert into ic_results values ('IC2', false, 'error: ' || sqlerrm);
  end;

  -- IC3: cambiar el precio de una fila actualiza solo esa y marca «cambios sin publicar».
  begin
    v_rows := '[
      {"sku":"CAM-1","name":"Camisa","price_minor":1200,"category":"Ropa","options":{"Opciones":["S","M"]},"image_urls":["https://x/a.jpg"],"stock":null,"option_stock":{"S":3,"M":2}},
      {"sku":"ROPA-001","name":"Gorra","price_minor":500,"category":"Ropa","image_urls":["https://x/b.jpg"],"stock":7}
    ]'::jsonb;
    v_out := public.import_catalog_items(v_t, v_rows, false);
    select price_minor into v_n from public.catalog_items where tenant_id = v_t and sku = 'CAM-1';
    select panel_changed_at into v_mark from public.tenants where id = v_t;
    insert into ic_results values ('IC3',
      (v_out #>> '{counts,updated}') = '1' and (v_out #>> '{counts,unchanged}') = '1'
        and v_out #>> '{rows,0,status}' = 'updated' and v_n = 1200 and v_mark is not null,
      format('salida=%s precio=%s marca=%s', v_out, v_n, v_mark));
  exception when others then
    insert into ic_results values ('IC3', false, 'error: ' || sqlerrm);
  end;

  -- IC4: un producto que no viene en las filas no se borra ni se toca.
  begin
    insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, category, image_urls, active)
    values (v_t, 'KEEP-1', 'Se queda', 900, 'USD', 'Otros', array['https://x/k.jpg'], true);
    select updated_at into v_upd from public.catalog_items where tenant_id = v_t and sku = 'KEEP-1';
    v_out := public.import_catalog_items(v_t,
      '[{"sku":"NEW-1","name":"Nuevo","price_minor":100,"category":"Otros","image_urls":["https://x/n.jpg"]}]'::jsonb, false);
    select count(*), max(updated_at) into v_cnt, v_upd2 from public.catalog_items where tenant_id = v_t and sku = 'KEEP-1';
    insert into ic_results values ('IC4', v_cnt = 1 and v_upd = v_upd2 and v_out ->> 'status' = 'ok',
      format('sigue=%s mismo updated_at=%s', v_cnt, v_upd = v_upd2));
  exception when others then
    insert into ic_results values ('IC4', false, 'error: ' || sqlerrm);
  end;

  -- IC5: un producto oculto por el dueño sigue oculto aunque se actualice.
  begin
    insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, category, image_urls, active)
    values (v_t, 'HID-1', 'Oculto', 900, 'USD', 'Otros', array['https://x/h.jpg'], false);
    v_out := public.import_catalog_items(v_t,
      '[{"sku":"HID-1","name":"Oculto","price_minor":950,"category":"Otros","image_urls":["https://x/h.jpg"]}]'::jsonb, false);
    select active, price_minor into v_row from public.catalog_items where tenant_id = v_t and sku = 'HID-1';
    insert into ic_results values ('IC5',
      (v_out #>> '{counts,updated}') = '1' and v_row.active is false and v_row.price_minor = 950,
      format('salida=%s fila=%s', v_out, to_jsonb(v_row)));
  exception when others then
    insert into ic_results values ('IC5', false, 'error: ' || sqlerrm);
  end;

  -- IC6: una fila inválida rechaza todo: no se guarda ni la buena.
  begin
    select count(*) into v_cnt from public.catalog_items where tenant_id = v_t;
    v_out := public.import_catalog_items(v_t, '[
      {"sku":"OK-1","name":"Buena","price_minor":100,"category":"Otros","image_urls":["https://x/o.jpg"]},
      {"sku":"BAD-1","name":"Mala","price_minor":0,"category":"Otros","image_urls":["https://x/p.jpg"]}
    ]'::jsonb, false);
    select count(*) into v_cnt2 from public.catalog_items where tenant_id = v_t;
    insert into ic_results values ('IC6',
      v_out ->> 'status' = 'rejected' and v_cnt = v_cnt2
        and v_out #>> '{rows,1,status}' = 'error' and v_out #>> '{rows,1,error}' = 'invalid_row'
        and v_out #>> '{rows,0,status}' = 'created',
      format('salida=%s antes=%s después=%s', v_out, v_cnt, v_cnt2));
  exception when others then
    insert into ic_results values ('IC6', false, 'error: ' || sqlerrm);
  end;

  -- IC7: SKU repetido en las filas → la segunda marca duplicate_sku y no se guarda nada.
  begin
    select count(*) into v_cnt from public.catalog_items where tenant_id = v_t;
    v_out := public.import_catalog_items(v_t, '[
      {"sku":"DUP-1","name":"Uno","price_minor":100,"category":"Otros","image_urls":["https://x/o.jpg"]},
      {"sku":"dup-1","name":"Dos","price_minor":100,"category":"Otros","image_urls":["https://x/p.jpg"]}
    ]'::jsonb, false);
    select count(*) into v_cnt2 from public.catalog_items where tenant_id = v_t;
    insert into ic_results values ('IC7',
      v_out ->> 'status' = 'rejected' and v_cnt = v_cnt2 and v_out #>> '{rows,1,error}' = 'duplicate_sku',
      format('salida=%s', v_out));
  exception when others then
    insert into ic_results values ('IC7', false, 'error: ' || sqlerrm);
  end;

  -- IC8: «solo revisar» da el mismo resultado que guardar y no escribe nada.
  begin
    v_rows := '[
      {"sku":null,"name":"Bufanda","price_minor":800,"category":"Ropa","image_urls":["https://x/q.jpg"]},
      {"sku":"KEEP-1","name":"Se queda","price_minor":999,"category":"Otros","image_urls":["https://x/k.jpg"]}
    ]'::jsonb;
    select count(*) into v_cnt from public.catalog_items where tenant_id = v_t;
    select price_minor into v_n from public.catalog_items where tenant_id = v_t and sku = 'KEEP-1';
    v_out := public.import_catalog_items(v_t, v_rows, true);
    select count(*) into v_cnt2 from public.catalog_items where tenant_id = v_t;
    v_out2 := public.import_catalog_items(v_t, v_rows, false);
    insert into ic_results values ('IC8',
      (v_out ->> 'dry_run')::boolean and v_cnt = v_cnt2 and v_n = 900
        and v_out -> 'rows' = v_out2 -> 'rows' and v_out #>> '{rows,0,sku}' = 'ROPA-002',
      format('revisar=%s guardar=%s', v_out -> 'rows', v_out2 -> 'rows'));
  exception when others then
    insert into ic_results values ('IC8', false, 'error: ' || sqlerrm);
  end;

  -- IC9: el mapa por talla debe coincidir con las opciones; con mapa bueno, stock = suma.
  begin
    v_out := public.import_catalog_items(v_t, '[
      {"sku":"TAL-1","name":"Polo","price_minor":100,"category":"Ropa","options":{"Opciones":["S","M"]},"image_urls":["https://x/o.jpg"],"option_stock":{"S":1}}
    ]'::jsonb, false);
    v_out2 := public.import_catalog_items(v_t, '[
      {"sku":"TAL-2","name":"Polo 2","price_minor":100,"category":"Ropa","options":{"Opciones":["S","M"]},"image_urls":["https://x/o.jpg"],"option_stock":{"S":4,"M":0}}
    ]'::jsonb, false);
    select stock into v_n from public.catalog_items where tenant_id = v_t and sku = 'TAL-2';
    select count(*) into v_cnt from public.catalog_items where tenant_id = v_t and sku = 'TAL-1';
    insert into ic_results values ('IC9',
      v_out ->> 'status' = 'rejected' and v_out #>> '{rows,0,error}' = 'option_stock_mismatch' and v_cnt = 0
        and v_out2 ->> 'status' = 'ok' and v_n = 4,
      format('mal=%s bien=%s stock=%s', v_out, v_out2, v_n));
  exception when others then
    insert into ic_results values ('IC9', false, 'error: ' || sqlerrm);
  end;

  -- IC10: más de 200 filas y negocio inexistente.
  begin
    v_ok := false; v_err := '';
    begin
      perform public.import_catalog_items(v_t,
        (select jsonb_agg(jsonb_build_object('name', 'x', 'price_minor', 1, 'category', 'Otros',
                                             'image_urls', jsonb_build_array('https://x/o.jpg')))
         from generate_series(1, 201)), false);
    exception when others then v_ok := sqlerrm like '%too many rows%'; end;
    begin
      perform public.import_catalog_items('f4000000-0000-4000-8000-0000000000ff', '[]'::jsonb, false);
      v_err := 'no falló';
    exception when others then v_err := sqlerrm; end;
    insert into ic_results values ('IC10', v_ok and v_err like '%tenant not found%',
      format('201=%s inexistente=%s', v_ok, v_err));
  exception when others then
    insert into ic_results values ('IC10', false, 'error: ' || sqlerrm);
  end;

  -- IC11: solo service_role.
  begin
    v_err := '';
    perform set_config('request.jwt.claim.role', 'anon', true);
    begin
      perform public.import_catalog_items(v_t, '[]'::jsonb, false);
    exception when others then v_err := sqlerrm; end;
    perform set_config('request.jwt.claim.role', 'service_role', true);
    insert into ic_results values ('IC11',
      v_err like '%only service_role%'
        and not has_function_privilege('anon', 'public.import_catalog_items(uuid, jsonb, boolean)', 'execute')
        and not has_function_privilege('authenticated', 'public.import_catalog_items(uuid, jsonb, boolean)', 'execute')
        and has_function_privilege('service_role', 'public.import_catalog_items(uuid, jsonb, boolean)', 'execute'),
      v_err);
  exception when others then
    insert into ic_results values ('IC11', false, 'error: ' || sqlerrm);
  end;

  -- IC12: removed_image_urls lista la foto que ya nadie usa, no la que otro producto aún usa.
  begin
    insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, category, image_urls, active)
    values (v_t, 'PH-A', 'A', 100, 'USD', 'Otros', array['https://x/u1.jpg','https://x/u2.jpg'], true),
           (v_t, 'PH-B', 'B', 100, 'USD', 'Otros', array['https://x/u2.jpg'], true);
    v_out := public.import_catalog_items(v_t,
      '[{"sku":"PH-A","name":"A","price_minor":100,"category":"Otros","image_urls":["https://x/u3.jpg"]}]'::jsonb, false);
    insert into ic_results values ('IC12',
      v_out -> 'removed_image_urls' = '["https://x/u1.jpg"]'::jsonb, v_out::text);
  exception when others then
    insert into ic_results values ('IC12', false, 'error: ' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from ic_results order by test_id;

rollback;
