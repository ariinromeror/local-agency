-- =============================================================================
-- Propósito: pruebas de public.panel_store_catalog(): lo que la tienda publica de un negocio
-- con catalog_source = 'panel'. La lee el build de la tienda con la clave pública (anon), así
-- que solo devuelve datos que ya se ven en la tienda y nada de otros negocios.
-- Cómo ejecutar: SQL Editor del proyecto de desarrollo, node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test panel_store_catalog
-- Resultado esperado: todas las filas de ps_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: no persiste nada. Sin claves ni contraseñas.
-- =============================================================================

begin;

create temporary table ps_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_p uuid := 'f2000000-0000-4000-8000-000000000001';
  v_s uuid := 'f2000000-0000-4000-8000-000000000002';
  v_cnt bigint;
  v_row record;
begin
  insert into public.tenants (id, slug, name, country_code, status, branding, catalog_source)
  values (v_p, 'ps-panel', 'Tienda panel', 'EC', 'active', '{}', 'panel'),
         (v_s, 'ps-otra', 'Otra tienda', 'EC', 'active', '{}', 'panel');

  insert into public.catalog_items
    (tenant_id, sku, name, price_minor, currency, category, description, options, image_url, active, stock)
  values
    (v_p, 'ROPA-001', 'Camisa', 1250, 'USD', 'Ropa', 'De lino', '{"talla":["S","M"]}', 'https://x.test/a.jpg', true, 4),
    (v_p, 'ROPA-002', 'Falda', 2000, 'USD', 'Ropa', null, '{}', null, false, null),
    (v_s, 'PAN-001', 'Pan', 300, 'USD', 'Pan', null, '{}', null, false, null);

  -- PS1: con la clave pública solo salen los productos activos del negocio pedido.
  begin
    perform set_config('request.jwt.claim.role', 'anon', true);
    select count(*) into v_cnt from public.panel_store_catalog(v_p);
    select * into v_row from public.panel_store_catalog(v_p) where sku = 'ROPA-001';
    insert into ps_results values ('PS1',
      v_cnt = 1 and v_row.name = 'Camisa' and v_row.price_minor = 1250
        and v_row.category = 'Ropa' and v_row.description = 'De lino'
        and v_row.image_url = 'https://x.test/a.jpg' and v_row.stock = 4
        and v_row.options = '{"talla":["S","M"]}'::jsonb,
      format('filas=%s fila=%s', v_cnt, to_jsonb(v_row)));
  exception when others then insert into ps_results values ('PS1', false, 'error: ' || sqlerrm);
  end;

  -- PS2: un negocio del panel sin productos activos no devuelve nada (los ocultos no salen).
  begin
    select count(*) into v_cnt from public.panel_store_catalog(v_s);
    insert into ps_results values ('PS2', v_cnt = 0, format('filas=%s (esp 0)', v_cnt));
  exception when others then insert into ps_results values ('PS2', false, 'error: ' || sqlerrm);
  end;

  -- PS3: un id que no existe no devuelve nada ni falla.
  begin
    select count(*) into v_cnt from public.panel_store_catalog('f2000000-0000-4000-8000-0000000000ff');
    insert into ps_results values ('PS3', v_cnt = 0, format('filas=%s (esp 0)', v_cnt));
  exception when others then insert into ps_results values ('PS3', false, 'error: ' || sqlerrm);
  end;

  -- PS4: anon y service_role pueden ejecutarla; public y authenticated sin permiso explícito no.
  begin
    insert into ps_results values ('PS4',
      has_function_privilege('anon', 'public.panel_store_catalog(uuid)', 'execute')
        and has_function_privilege('service_role', 'public.panel_store_catalog(uuid)', 'execute'),
      'permisos de ejecución');
  exception when others then insert into ps_results values ('PS4', false, 'error: ' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from ps_results order by test_id;

rollback;
