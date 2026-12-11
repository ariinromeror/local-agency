-- =============================================================================
-- Propósito: pruebas de public.agency_tenant_usage() y public.agency_project_usage(): cuánto
-- pesa cada negocio (productos, fotos, bytes) y el proyecto entero. Solo las lee el CRM.
-- Cómo ejecutar: node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test peso_negocios
-- Resultado esperado: todas las filas de pn_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: no persiste nada. Sin claves ni contraseñas.
-- =============================================================================

begin;

create temporary table pn_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_a uuid := 'f5000000-0000-4000-8000-000000000001';
  v_b uuid := 'f5000000-0000-4000-8000-000000000002';
  v_c uuid := 'f5000000-0000-4000-8000-000000000003';
  v_ra record;
  v_rb record;
  v_rc record;
  v_exp bigint;
  v_n integer;
  v_err text;
  v_out jsonb;
begin
  insert into public.tenants (id, slug, name, country_code, status, branding, catalog_source)
  values (v_a, 'pn-a', 'Peso A', 'EC', 'active', '{}', 'panel'),
         (v_b, 'pn-b', 'Peso B', 'EC', 'active', '{}', 'panel'),
         (v_c, 'pn-c', 'Peso C vacío', 'EC', 'active', '{}', 'panel');

  insert into public.catalog_items (tenant_id, sku, name, price_minor, currency) values
    (v_a, 'PN-1', 'Uno', 100, 'USD'), (v_a, 'PN-2', 'Dos', 200, 'USD'), (v_a, 'PN-3', 'Tres', 300, 'USD'),
    (v_b, 'PN-1', 'Uno', 100, 'USD');

  insert into storage.buckets (id, name) values ('pn-otro-bucket', 'pn-otro-bucket')
    on conflict (id) do nothing;
  insert into storage.objects (bucket_id, name, metadata) values
    ('catalog-photos', v_a::text || '/a.jpg', '{"size":1000}'),
    ('catalog-photos', v_a::text || '/b.jpg', '{"size":2500}'),
    ('catalog-photos', v_b::text || '/a.jpg', '{"size":700}'),
    ('pn-otro-bucket', v_a::text || '/z.jpg', '{"size":999999}');

  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- PN1: cuentas y bytes por negocio exactos.
  begin
    select * into v_ra from public.agency_tenant_usage() where tenant_id = v_a;
    select * into v_rb from public.agency_tenant_usage() where tenant_id = v_b;
    select coalesce(sum(pg_column_size(c.*)), 0)::bigint into v_exp from public.catalog_items c where c.tenant_id = v_a;
    insert into pn_results values ('PN1',
      v_ra.products = 3 and v_ra.photos = 2 and v_ra.photo_bytes = 3500 and abs(v_ra.data_bytes - v_exp) <= v_exp * 0.05 and v_exp > 0
        and v_rb.products = 1 and v_rb.photos = 1 and v_rb.photo_bytes = 700,
      format('A=%s/%s/%s/%s (datos esperados ±5%% de %s); B=%s/%s/%s',
        v_ra.products, v_ra.photos, v_ra.photo_bytes, v_ra.data_bytes, v_exp, v_rb.products, v_rb.photos, v_rb.photo_bytes));
  exception when others then insert into pn_results values ('PN1', false, 'error: ' || sqlerrm);
  end;

  -- PN2: un objeto de otro bucket no cuenta (el de 999999 bytes de A).
  begin
    select * into v_ra from public.agency_tenant_usage() where tenant_id = v_a;
    insert into pn_results values ('PN2', v_ra.photos = 2 and v_ra.photo_bytes < 999999,
      format('fotos=%s bytes=%s', v_ra.photos, v_ra.photo_bytes));
  exception when others then insert into pn_results values ('PN2', false, 'error: ' || sqlerrm);
  end;

  -- PN3: un negocio sin nada sale en la lista con ceros.
  begin
    select * into v_rc from public.agency_tenant_usage() where tenant_id = v_c;
    insert into pn_results values ('PN3',
      v_rc.tenant_id is not null and v_rc.products = 0 and v_rc.photos = 0 and v_rc.photo_bytes = 0 and v_rc.data_bytes = 0,
      format('C=%s/%s/%s/%s', v_rc.products, v_rc.photos, v_rc.photo_bytes, v_rc.data_bytes));
  exception when others then insert into pn_results values ('PN3', false, 'error: ' || sqlerrm);
  end;

  -- PN4: con anon o authenticated las dos funciones lanzan.
  begin
    v_n := 0;
    perform set_config('request.jwt.claim.role', 'anon', true);
    begin perform * from public.agency_tenant_usage(); exception when others then
      if sqlerrm = 'agency_tenant_usage: only service_role may execute' then v_n := v_n + 1; end if; end;
    begin perform public.agency_project_usage(); exception when others then
      if sqlerrm = 'agency_project_usage: only service_role may execute' then v_n := v_n + 1; end if; end;
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    begin perform * from public.agency_tenant_usage(); exception when others then
      if sqlerrm = 'agency_tenant_usage: only service_role may execute' then v_n := v_n + 1; end if; end;
    begin perform public.agency_project_usage(); exception when others then
      if sqlerrm = 'agency_project_usage: only service_role may execute' then v_n := v_n + 1; end if; end;
    perform set_config('request.jwt.claim.role', 'service_role', true);
    insert into pn_results values ('PN4', v_n = 4, format('rechazos=%s de 4', v_n));
  exception when others then
    perform set_config('request.jwt.claim.role', 'service_role', true);
    insert into pn_results values ('PN4', false, 'error: ' || sqlerrm);
  end;

  -- PN5: el resumen del proyecto trae las dos claves numéricas.
  begin
    v_out := public.agency_project_usage();
    insert into pn_results values ('PN5',
      jsonb_typeof(v_out -> 'db_bytes') = 'number' and jsonb_typeof(v_out -> 'storage_bytes') = 'number'
        and (v_out ->> 'db_bytes')::bigint > 0 and (v_out ->> 'storage_bytes')::bigint >= 1002199,
      coalesce(v_out::text, 'null'));
  exception when others then insert into pn_results values ('PN5', false, 'error: ' || sqlerrm);
  end;

  -- PN6: anon y authenticated no tienen permiso de ejecución sobre las funciones.
  begin
    insert into pn_results values ('PN6',
      not has_function_privilege('anon', 'public.agency_tenant_usage()', 'execute')
        and not has_function_privilege('authenticated', 'public.agency_tenant_usage()', 'execute')
        and not has_function_privilege('anon', 'public.agency_project_usage()', 'execute')
        and not has_function_privilege('authenticated', 'public.agency_project_usage()', 'execute'),
      'permisos de ejecución');
  exception when others then insert into pn_results values ('PN6', false, 'error: ' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from pn_results order by test_id;

rollback;
