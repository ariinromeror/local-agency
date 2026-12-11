-- =============================================================================
-- Propósito: pruebas de los índices y las restricciones de estado de las tablas en uso
-- (T42 / auditoría DB-09; ADR 021 limita el alcance a payments, tenant_integrations y orders).
-- Cómo ejecutar: SQL Editor del proyecto de desarrollo, node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test constraints
-- Resultado esperado: todas las filas de k_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: no persiste nada. Sin claves ni contraseñas.
-- =============================================================================

begin;

create temporary table k_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_a uuid := 'e1000000-0000-4000-8000-000000000001';
  v_k1 uuid := 'e1000000-0000-4000-8000-000000000002';
  v_ok boolean;
begin
  insert into public.tenants (id, slug, name, country_code, status, branding)
  values (v_a, 'con-a', 'Con A', 'EC', 'active', '{}'),
         (v_k1, 'con-k1', 'Con K1', 'EC', 'active', '{}');

  -- K1: un estado inventado en tenant_integrations es rechazado por el check.
  begin
    insert into public.tenant_integrations (tenant_id, kind, external_id, status)
    values (v_k1, 'site', 'https://k1.pages.dev', 'xyz');
    insert into k_results values ('K1', false, 'aceptó status = xyz');
  exception when check_violation then
    insert into k_results values ('K1', true, 'check_violation: ' || sqlerrm);
  end;

  -- K2: cada estado permitido se acepta.
  begin
    insert into public.tenant_integrations (tenant_id, kind, external_id, status)
    values (v_a, 'google_calendar', 'cal-k2', 'pending'),
           (v_a, 'site', 'https://k2.pages.dev', 'active'),
           (v_a, 'telegram', '-100222333', 'error'),
           (v_a, 'whatsapp', 'wa-k2', 'disabled');
    insert into k_results values ('K2', true, 'pending, active, error y disabled aceptados');
  exception when others then
    insert into k_results values ('K2', false, 'error=' || sqlerrm);
  end;

  -- K3: set_tenant_integration (la vía que usa agency-api) sigue funcionando: escribe 'active'.
  begin
    perform set_config('request.jwt.claim.role', 'service_role', true);
    perform public.set_tenant_integration(v_a, 'google_calendar', 'cal-k3');
    select status = 'active' into v_ok
    from public.tenant_integrations where tenant_id = v_a and kind = 'google_calendar';
    insert into k_results values ('K3', coalesce(v_ok, false), 'status escrito por set_tenant_integration');
  exception when others then
    insert into k_results values ('K3', false, 'error=' || sqlerrm);
  end;
end;
$$;

-- K4 / K5: índices para las claves foráneas de payments (plan_id y recorded_by).
insert into k_results
select 'K4',
  exists (
    select 1 from pg_index as i
    join pg_attribute as a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
    where i.indrelid = 'public.payments'::regclass and a.attname = 'plan_id'
  ),
  'índice encabezado por payments.plan_id';

insert into k_results
select 'K5',
  exists (
    select 1 from pg_index as i
    join pg_attribute as a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
    where i.indrelid = 'public.payments'::regclass and a.attname = 'recorded_by'
  ),
  'índice encabezado por payments.recorded_by';

select test_id, passed, detail from k_results order by test_id;

rollback;
