-- =============================================================================
-- Propósito: pruebas de la migración 20261129140000 (cupo de fotos por fotos distintas, paso 37):
--   catalog_photo_quota_left = tope del negocio menos las URLs de foto distintas que usan sus
--   productos (ya no cuenta archivos del bucket de Supabase: con R2 no los vería).
-- Cómo ejecutar: node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test cupo_fotos_r2
-- Resultado esperado: todas las filas de cq_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: crea negocios efímeros y los deshace al final.
-- =============================================================================

begin;

create temporary table cq_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_t    uuid := 'f9000000-0000-4000-8000-000000000001';
  v_u    uuid := 'f9000000-0000-4000-8000-000000000002';
  v_left integer;
  v_err  text;
begin
  insert into public.tenants (id, slug, name, country_code, status, catalog_source)
  values (v_t, 'cq-t', 'Cq t', 'EC', 'active', 'panel'),
         (v_u, 'cq-u', 'Cq u', 'EC', 'active', 'panel');

  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- CQ3: sin fotos, el tope completo (300 por defecto).
  begin
    v_left := public.catalog_photo_quota_left(v_t);
    insert into cq_results values ('CQ3', v_left = 300, format('cupo sin fotos = %s', v_left));
  exception when others then
    insert into cq_results values ('CQ3', false, 'error: ' || sqlerrm);
  end;

  -- CQ1: 3 fotos distintas = 3 usadas (el bucket de Supabase ya no cuenta).
  begin
    insert into storage.objects (bucket_id, name) values
      ('catalog-photos', v_t::text || '/viejo1.jpg'), ('catalog-photos', v_t::text || '/viejo2.jpg');
    insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, category, image_urls, active)
    values (v_t, 'A', 'A', 100, 'USD', 'Otros', array['https://m/t/1-800.webp', 'https://m/t/2-800.webp'], true),
           (v_t, 'B', 'B', 100, 'USD', 'Otros', array['https://m/t/3-800.webp'], true),
           (v_u, 'A', 'A otro', 100, 'USD', 'Otros', array['https://m/u/1-800.webp'], true);
    v_left := public.catalog_photo_quota_left(v_t);
    insert into cq_results values ('CQ1', v_left = 297, format('cupo con 3 fotos distintas = %s', v_left));
  exception when others then
    insert into cq_results values ('CQ1', false, 'error: ' || sqlerrm);
  end;

  -- CQ2: la misma foto en 2 productos cuenta una sola vez.
  begin
    insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, category, image_urls, active)
    values (v_t, 'C', 'C', 100, 'USD', 'Otros', array['https://m/t/1-800.webp'], true);
    v_left := public.catalog_photo_quota_left(v_t);
    insert into cq_results values ('CQ2', v_left = 297, format('cupo con una foto repetida = %s', v_left));
  exception when others then
    insert into cq_results values ('CQ2', false, 'error: ' || sqlerrm);
  end;

  -- CQ4: respeta photo_quota.
  begin
    update public.tenants set photo_quota = 3 where id = v_t;
    v_left := public.catalog_photo_quota_left(v_t);
    insert into cq_results values ('CQ4.a', v_left = 0, format('tope 3 con 3 fotos = %s', v_left));
    update public.tenants set photo_quota = 2 where id = v_t;
    v_left := public.catalog_photo_quota_left(v_t);
    insert into cq_results values ('CQ4.b', v_left = 0, format('tope 2 con 3 fotos = %s (nunca negativo)', v_left));
    update public.tenants set photo_quota = 10 where id = v_t;
    v_left := public.catalog_photo_quota_left(v_t);
    insert into cq_results values ('CQ4.c', v_left = 7, format('tope 10 con 3 fotos = %s', v_left));
  exception when others then
    insert into cq_results values ('CQ4', false, 'error: ' || sqlerrm);
  end;

  -- CQ5: solo service_role.
  begin
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    begin
      perform public.catalog_photo_quota_left(v_t);
      v_err := 'aceptó a authenticated';
    exception when others then v_err := sqlerrm; end;
    perform set_config('request.jwt.claim.role', 'service_role', true);
    insert into cq_results values ('CQ5.a', v_err = 'catalog_photo_quota_left: only service_role may execute', v_err);
    insert into cq_results values ('CQ5.b',
      not has_function_privilege('anon', 'public.catalog_photo_quota_left(uuid)', 'execute')
        and not has_function_privilege('authenticated', 'public.catalog_photo_quota_left(uuid)', 'execute')
        and has_function_privilege('service_role', 'public.catalog_photo_quota_left(uuid)', 'execute'),
      'permisos de la función');
  exception when others then
    perform set_config('request.jwt.claim.role', 'service_role', true);
    insert into cq_results values ('CQ5', false, 'error: ' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from cq_results order by test_id;

rollback;
