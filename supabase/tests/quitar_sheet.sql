-- =============================================================================
-- Propósito: pruebas de la migración 20261121120000 (B10, M8): la base ya no sabe de Google
--   Sheets. 'sheet' deja de ser un valor de tenants.catalog_source y un tipo de integración,
--   store_for_origin() ya no devuelve sheet_id ni catalog_source, y tenant_publish_state pierde
--   pending_count y checked_at (claim_publish_slot sigue reservando el turno).
-- Cómo ejecutar: SQL Editor del proyecto de desarrollo, node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test quitar_sheet
-- Resultado esperado: todas las filas de qs_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: crea negocios efímeros y los deshace al final.
-- =============================================================================

begin;

create temporary table qs_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_now timestamptz := timezone('utc', now());
  v_t   uuid := 'f6000000-0000-4000-8000-000000000001';
  v_json jsonb;
  v_ok boolean;
  v_n integer;
begin
  insert into public.tenants (id, slug, name, country_code, status, paid_until)
  values (v_t, 'qs-uno', 'Qs uno', 'EC', 'active', v_now + interval '10 days');

  -- QS1: catalog_source = 'sheet' ya no se acepta (ni al actualizar ni al insertar).
  begin
    update public.tenants set catalog_source = 'sheet' where id = v_t;
    insert into qs_results values ('QS1', false, 'aceptó catalog_source = sheet');
  exception when check_violation then
    insert into qs_results values ('QS1', true, 'sheet rechazado');
  when others then
    insert into qs_results values ('QS1', false, 'error: ' || sqlerrm);
  end;

  -- QS2: set_tenant_integration ya no acepta el tipo 'sheet'.
  begin
    perform set_config('request.jwt.claim.role', 'service_role', true);
    perform public.set_tenant_integration(v_t, 'sheet', 'SHEET-QS-0123456789abcdef');
    insert into qs_results values ('QS2', false, 'aceptó la integración sheet');
  exception when others then
    insert into qs_results values ('QS2', sqlerrm like '%invalid kind%', sqlerrm);
  end;

  -- QS3: la tabla tampoco deja guardar una fila de tipo 'sheet' a mano.
  begin
    insert into public.tenant_integrations (tenant_id, kind, external_id, status)
    values (v_t, 'sheet', 'SHEET-QS-0123456789abcdef', 'active');
    insert into qs_results values ('QS3', false, 'aceptó una fila sheet');
  exception when check_violation then
    insert into qs_results values ('QS3', true, 'fila sheet rechazada');
  when others then
    insert into qs_results values ('QS3', false, 'error: ' || sqlerrm);
  end;

  -- QS4: store_for_origin() no trae sheet_id ni catalog_source, y sigue trayendo lo demás.
  begin
    perform set_config('request.jwt.claim.role', 'service_role', true);
    perform public.set_tenant_integration(v_t, 'site', 'https://qs.pages.dev');
    perform public.set_tenant_integration(v_t, 'telegram', '-100123');
    select to_jsonb(r) into v_json from public.store_for_origin('https://qs.pages.dev') as r;
    insert into qs_results values ('QS4',
      v_json is not null
        and not (v_json ? 'sheet_id') and not (v_json ? 'catalog_source')
        and v_json ->> 'telegram_chat_id' = '-100123'
        and v_json ->> 'site_url' = 'https://qs.pages.dev'
        and v_json ->> 'tenant_id' = v_t::text,
      coalesce(v_json::text, 'sin fila'));
  exception when others then
    insert into qs_results values ('QS4', false, 'error: ' || sqlerrm);
  end;

  -- QS5: tenant_publish_state ya no tiene pending_count ni checked_at.
  begin
    select count(*) into v_n from information_schema.columns
    where table_schema = 'public' and table_name = 'tenant_publish_state'
      and column_name in ('pending_count', 'checked_at');
    insert into qs_results values ('QS5', v_n = 0, format('columnas sobrantes=%s', v_n));
  exception when others then
    insert into qs_results values ('QS5', false, 'error: ' || sqlerrm);
  end;

  -- QS6: claim_publish_slot sigue reservando el turno: el primero gana, el segundo no.
  begin
    perform set_config('request.jwt.claim.role', 'service_role', true);
    v_ok := public.claim_publish_slot(
      v_t, '{"run":{"status":"queued","started_at":"2999-01-01T00:00:00Z"}}'::jsonb,
      timezone('utc', now()) - interval '1 hour');
    insert into qs_results values ('QS6a', v_ok, 'primero gana');
    v_ok := public.claim_publish_slot(
      v_t, '{"run":{"status":"queued","started_at":"2999-01-01T00:00:00Z"}}'::jsonb,
      timezone('utc', now()) - interval '1 hour');
    insert into qs_results values ('QS6b', not v_ok, 'segundo no gana');
  exception when others then
    insert into qs_results values ('QS6a', false, 'error: ' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from qs_results order by test_id;

rollback;
