-- =============================================================================
-- Propósito: pruebas de tenants.panel_changed_at (semana corta del panel, bloque 4): la base anota
--   cuándo cambió algo que la tienda mostraría (producto nuevo, editado o borrado, stock que cruza
--   el 0, ajustes de la tienda), solo en negocios con catalog_source = 'panel'.
-- Cómo ejecutar: SQL Editor del proyecto de desarrollo, node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test panel_changed_at
-- Resultado esperado: todas las filas de pc_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: crea negocios y productos efímeros y los deshace al final.
-- =============================================================================

begin;

create temporary table pc_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_a    uuid := 'f2000000-0000-4000-8000-000000000001';
  v_b    uuid := 'f2000000-0000-4000-8000-000000000002';
  v_s    uuid := 'f2000000-0000-4000-8000-000000000003';
  v_now  timestamptz := timezone('utc', now());
  v_mark timestamptz;
  v_mark_b timestamptz;
  v_json jsonb;
begin
  insert into public.tenants (id, slug, name, country_code, status, paid_until)
  values
    (v_a, 'pc-a', 'Pc a', 'EC', 'active', v_now + interval '10 days'),
    (v_b, 'pc-b', 'Pc b', 'EC', 'active', v_now + interval '10 days');
  update public.tenants set catalog_source = 'panel' where id in (v_a, v_b);

  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- PC1: un producto nuevo en un negocio del panel marca.
  begin
    update public.tenants set panel_changed_at = null where id in (v_a, v_b);
    insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, stock)
    values (v_a, 'PC-001', 'Pan', 100, 'USD', 5);
    select panel_changed_at into v_mark from public.tenants where id = v_a;
    insert into pc_results values ('PC1', v_mark is not null, format('marca=%s', v_mark));
  exception when others then
    insert into pc_results values ('PC1', false, 'error: ' || sqlerrm);
  end;

  -- PC2: cambiar el nombre marca.
  begin
    update public.tenants set panel_changed_at = null where id = v_a;
    update public.catalog_items set name = 'Pan de yuca' where tenant_id = v_a and sku = 'PC-001';
    select panel_changed_at into v_mark from public.tenants where id = v_a;
    insert into pc_results values ('PC2', v_mark is not null, format('marca=%s', v_mark));
  exception when others then
    insert into pc_results values ('PC2', false, 'error: ' || sqlerrm);
  end;

  -- PC3: stock de 5 a 4 no marca.
  begin
    update public.tenants set panel_changed_at = null where id = v_a;
    update public.catalog_items set stock = 4 where tenant_id = v_a and sku = 'PC-001';
    select panel_changed_at into v_mark from public.tenants where id = v_a;
    insert into pc_results values ('PC3', v_mark is null, format('marca=%s', v_mark));
  exception when others then
    insert into pc_results values ('PC3', false, 'error: ' || sqlerrm);
  end;

  -- PC4: stock de 1 a 0 marca; de 0 a 3 marca.
  begin
    update public.catalog_items set stock = 1 where tenant_id = v_a and sku = 'PC-001';
    update public.tenants set panel_changed_at = null where id = v_a;
    update public.catalog_items set stock = 0 where tenant_id = v_a and sku = 'PC-001';
    select panel_changed_at into v_mark from public.tenants where id = v_a;
    update public.tenants set panel_changed_at = null where id = v_a;
    update public.catalog_items set stock = 3, active = true where tenant_id = v_a and sku = 'PC-001';
    select panel_changed_at into v_mark_b from public.tenants where id = v_a;
    insert into pc_results values ('PC4', v_mark is not null and v_mark_b is not null,
      format('a 0=%s; de 0=%s', v_mark, v_mark_b));
  exception when others then
    insert into pc_results values ('PC4', false, 'error: ' || sqlerrm);
  end;

  -- PC5: stock de null a 5 no marca.
  begin
    update public.catalog_items set stock = null where tenant_id = v_a and sku = 'PC-001';
    update public.tenants set panel_changed_at = null where id = v_a;
    update public.catalog_items set stock = 5 where tenant_id = v_a and sku = 'PC-001';
    select panel_changed_at into v_mark from public.tenants where id = v_a;
    insert into pc_results values ('PC5', v_mark is null, format('marca=%s', v_mark));
  exception when others then
    insert into pc_results values ('PC5', false, 'error: ' || sqlerrm);
  end;

  -- PC6: borrar un producto marca.
  begin
    insert into public.catalog_items (tenant_id, sku, name, price_minor, currency)
    values (v_a, 'PC-002', 'Borrable', 100, 'USD');
    update public.tenants set panel_changed_at = null where id = v_a;
    delete from public.catalog_items where tenant_id = v_a and sku = 'PC-002';
    select panel_changed_at into v_mark from public.tenants where id = v_a;
    insert into pc_results values ('PC6', v_mark is not null, format('marca=%s', v_mark));
  exception when others then
    insert into pc_results values ('PC6', false, 'error: ' || sqlerrm);
  end;

  -- PC7: cambiar store_settings marca; cambiar solo publish_started_at no.
  begin
    update public.tenants set panel_changed_at = null where id = v_a;
    update public.tenants set store_settings = '{"nombre_negocio": "Nuevo"}'::jsonb where id = v_a;
    select panel_changed_at into v_mark from public.tenants where id = v_a;
    update public.tenants set panel_changed_at = null where id = v_a;
    update public.tenants set publish_started_at = v_now where id = v_a;
    select panel_changed_at into v_mark_b from public.tenants where id = v_a;
    insert into pc_results values ('PC7', v_mark is not null and v_mark_b is null,
      format('ajustes=%s; publicar=%s', v_mark, v_mark_b));
  exception when others then
    insert into pc_results values ('PC7', false, 'error: ' || sqlerrm);
  end;

  -- PC8: el cambio de un negocio no marca a otro.
  begin
    update public.tenants set panel_changed_at = null where id in (v_a, v_b);
    update public.catalog_items set name = 'Otro' where tenant_id = v_a and sku = 'PC-001';
    select panel_changed_at into v_mark_b from public.tenants where id = v_b;
    insert into pc_results values ('PC8', v_mark_b is null
        and (select panel_changed_at is not null from public.tenants where id = v_a),
      format('otro negocio=%s', v_mark_b));
  exception when others then
    insert into pc_results values ('PC8', false, 'error: ' || sqlerrm);
  end;

  -- PC9: create_order + confirm_order con stock 5 y cantidad 1 (baja a 4) no marca.
  begin
    update public.catalog_items set stock = 5 where tenant_id = v_a and sku = 'PC-001';
    perform public.create_order(v_a, 'PED-PC000001', '593991111111', 'Ana', 'pickup', null, 100, 'web',
      jsonb_build_array(jsonb_build_object('sku', 'PC-001', 'qty', 1, 'unit_price_minor', 100)));
    update public.tenants set panel_changed_at = null where id = v_a;
    v_json := public.confirm_order(v_a, 'PED-PC000001');
    select panel_changed_at into v_mark from public.tenants where id = v_a;
    insert into pc_results values ('PC9',
      v_mark is null and (select stock from public.catalog_items where tenant_id = v_a and sku = 'PC-001') = 4,
      format('confirm=%s; marca=%s', v_json, v_mark));
  exception when others then
    insert into pc_results values ('PC9', false, 'error: ' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from pc_results order by test_id;

rollback;
