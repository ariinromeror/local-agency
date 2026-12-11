-- =============================================================================
-- Propósito: pruebas de public.set_tenant_integration() y de la unicidad de integraciones
-- (T28 / auditoría AR-04, DB-06, V-05; ADR 021: la configuración por negocio vive en
-- tenant_integrations, no en tenants.branding).
-- Cómo ejecutar: SQL Editor del proyecto de desarrollo, node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test integrations
-- Resultado esperado: todas las filas de i_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: no persiste nada. Sin claves ni contraseñas.
-- =============================================================================

begin;

create temporary table i_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_a uuid := 'd1000000-0000-4000-8000-000000000001';
  v_b uuid := 'd1000000-0000-4000-8000-000000000002';
  v_cnt bigint;
  v_ext text;
  v_all jsonb;
  v_el jsonb;
  v_state text;
begin
  insert into public.tenants (id, slug, name, country_code, status, branding)
  values (v_a, 'int-a', 'Int A', 'EC', 'active', '{"template_id":"panaderia"}'),
         (v_b, 'int-b', 'Int B', 'EC', 'active', '{}');

  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- I1: alta de google_calendar, site y telegram; el site se guarda sin barra final.
  begin
    perform public.set_tenant_integration(v_a, 'google_calendar', 'CAL-A-0123456789abcdef');
    perform public.set_tenant_integration(v_a, 'site', 'https://a.pages.dev/');
    perform public.set_tenant_integration(v_a, 'telegram', '-1001234567890');
    select external_id into v_ext from public.tenant_integrations where tenant_id = v_a and kind = 'site';
    select count(*) into v_cnt from public.tenant_integrations where tenant_id = v_a;
    insert into i_results values ('I1', v_cnt = 3 and v_ext = 'https://a.pages.dev',
      format('filas=%s site guardado=%s', v_cnt, v_ext));
  exception when others then insert into i_results values ('I1', false, 'error: ' || sqlerrm);
  end;

  -- I2: cambiar el valor actualiza la fila (una por tipo y negocio), no crea otra.
  begin
    perform public.set_tenant_integration(v_a, 'google_calendar', 'CAL-A-NEW-0123456789abcd');
    select count(*) into v_cnt from public.tenant_integrations where tenant_id = v_a and kind = 'google_calendar';
    select external_id into v_ext from public.tenant_integrations where tenant_id = v_a and kind = 'google_calendar';
    insert into i_results values ('I2', v_cnt = 1 and v_ext = 'CAL-A-NEW-0123456789abcd',
      format('filas calendario=%s valor=%s', v_cnt, v_ext));
  exception when others then insert into i_results values ('I2', false, 'error: ' || sqlerrm);
  end;

  -- I3: un valor nulo o en blanco borra la integración.
  begin
    perform public.set_tenant_integration(v_a, 'telegram', null);
    perform public.set_tenant_integration(v_a, 'site', '   ');
    select count(*) into v_cnt from public.tenant_integrations where tenant_id = v_a and kind in ('telegram', 'site');
    insert into i_results values ('I3', v_cnt = 0, format('filas telegram+site tras borrar=%s (esp 0)', v_cnt));
  exception when others then insert into i_results values ('I3', false, 'error: ' || sqlerrm);
  end;

  -- I4: dos negocios no pueden compartir el mismo valor del mismo tipo (unicidad en la base de datos).
  begin
    perform public.set_tenant_integration(v_b, 'google_calendar', 'CAL-A-NEW-0123456789abcd');
    insert into i_results values ('I4', false, 'aceptó un valor ya usado por otro negocio');
  exception when unique_violation then
    select count(*) into v_cnt from public.tenant_integrations where tenant_id = v_b;
    insert into i_results values ('I4', v_cnt = 0, format('unique_violation; filas de B=%s (esp 0)', v_cnt));
  when others then insert into i_results values ('I4', false, 'error inesperado: ' || sqlerrm);
  end;

  -- I5: lo mismo para el site, aunque uno lleve barra final (se normaliza antes de comparar).
  begin
    perform public.set_tenant_integration(v_a, 'site', 'https://a.pages.dev');
    perform public.set_tenant_integration(v_b, 'site', 'https://a.pages.dev/');
    insert into i_results values ('I5', false, 'aceptó el mismo site con barra final');
  exception when unique_violation then
    insert into i_results values ('I5', true, 'unique_violation con y sin barra final');
  when others then insert into i_results values ('I5', false, 'error inesperado: ' || sqlerrm);
  end;

  -- I6: el mismo negocio puede volver a guardar su propio valor (no choca consigo mismo).
  begin
    perform public.set_tenant_integration(v_a, 'site', 'https://a.pages.dev');
    insert into i_results values ('I6', true, 'idempotente para el mismo negocio');
  exception when others then insert into i_results values ('I6', false, 'error: ' || sqlerrm);
  end;

  -- I7: un tipo desconocido se rechaza.
  begin
    perform public.set_tenant_integration(v_a, 'ftp', 'x');
    insert into i_results values ('I7', false, 'aceptó un tipo desconocido');
  exception when others then
    insert into i_results values ('I7', sqlerrm like '%kind%' or sqlstate = '23514', 'error=' || sqlerrm);
  end;

  -- I8: un negocio inexistente falla (clave foránea) sin dejar filas.
  begin
    perform public.set_tenant_integration('d1000000-0000-4000-8000-0000000000ff', 'site', 'https://x.pages.dev');
    insert into i_results values ('I8', false, 'aceptó un negocio inexistente');
  exception when others then
    insert into i_results values ('I8', sqlstate = '23503', format('sqlstate=%s', sqlstate));
  end;

  -- I9: el listado de negocios trae las integraciones en la misma llamada.
  begin
    perform public.set_tenant_integration(v_a, 'telegram', '-100999');
    select coalesce(jsonb_agg(x), '[]'::jsonb) into v_all from public.tenants_with_entitlements() as x;
    select e into v_el from jsonb_array_elements(v_all) e where e ->> 'id' = v_a::text;
    insert into i_results values ('I9',
      v_el #>> '{integrations,google_calendar}' = 'CAL-A-NEW-0123456789abcd'
        and v_el #>> '{integrations,site}' = 'https://a.pages.dev'
        and v_el #>> '{integrations,telegram}' = '-100999',
      format('integrations=%s', v_el -> 'integrations'));
    select e into v_el from jsonb_array_elements(v_all) e where e ->> 'id' = v_b::text;
    insert into i_results values ('I9b', v_el -> 'integrations' = '{}'::jsonb,
      format('negocio sin integraciones=%s', v_el -> 'integrations'));
  exception when others then
    insert into i_results values ('I9', false, 'error: ' || sqlerrm);
  end;

  -- I10: solo service_role.
  perform set_config('request.jwt.claim.role', '', true);
  begin
    perform public.set_tenant_integration(v_a, 'site', 'https://z.pages.dev');
    insert into i_results values ('I10', false, 'ejecutó sin ser service_role');
  exception when others then
    insert into i_results values ('I10',
      sqlerrm = 'set_tenant_integration: only service_role may execute'
        and not has_function_privilege('anon', 'public.set_tenant_integration(uuid,text,text)', 'execute')
        and not has_function_privilege('authenticated', 'public.set_tenant_integration(uuid,text,text)', 'execute')
        and has_function_privilege('service_role', 'public.set_tenant_integration(uuid,text,text)', 'execute'),
      'error=' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from i_results order by test_id;

rollback;
