-- =============================================================================
-- Propósito: pruebas de la migración 20261219120000 (touch_owner_last_seen, «Entró por última vez»).
-- Cómo ejecutar: node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test owner_last_seen
-- Resultado esperado: todas las filas de ols_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK.
-- =============================================================================

begin;

create temporary table ols_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;
grant all on ols_results to public;

do $$
declare
  v_a  uuid := 'fe000000-0000-4000-8000-000000000001';
  v_b  uuid := 'fe000000-0000-4000-8000-000000000002';
  v_ua uuid := 'fe000000-0000-4000-8000-0000000000a1';
  v_now timestamptz := now();
  v_seen timestamptz;
  v_ok boolean;
begin
  insert into public.tenants (id, slug, name, country_code, status, catalog_source)
  values (v_a, 'ols-a', 'Ols a', 'EC', 'active', 'panel'),
         (v_b, 'ols-b', 'Ols b', 'EC', 'active', 'panel');
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values
    ('00000000-0000-0000-0000-000000000000', v_ua, 'authenticated', 'authenticated', 'ols-a@ejemplo.com',
     extensions.crypt('x', extensions.gen_salt('bf')), v_now, '{}'::jsonb, '{}'::jsonb, v_now, v_now);
  insert into public.tenant_members (tenant_id, user_id, role) values (v_a, v_ua, 'owner');

  -- OLS1: nace vacío; tras tocar, la hora queda guardada y la función dice true.
  select last_seen_at into v_seen from public.tenant_members where tenant_id = v_a and user_id = v_ua;
  set local role service_role;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  v_ok := v_seen is null and public.touch_owner_last_seen(v_ua, v_a) is true;
  reset role;
  select last_seen_at into v_seen from public.tenant_members where tenant_id = v_a and user_id = v_ua;
  insert into ols_results values ('OLS1', v_ok and v_seen is not null, coalesce(v_seen::text, 'null'));

  -- OLS2: un usuario que no es de ese negocio no escribe nada (false) y no toca otras filas.
  set local role service_role;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  v_ok := public.touch_owner_last_seen(v_ua, v_b) is false;
  reset role;
  insert into ols_results values ('OLS2', v_ok, 'otro negocio → false');

  -- OLS3: solo service_role la ejecuta.
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v_ua, 'role', 'authenticated')::text, true);
  v_ok := false;
  begin
    perform public.touch_owner_last_seen(v_ua, v_a);
  exception when insufficient_privilege then v_ok := true; end;
  reset role;
  insert into ols_results values ('OLS3', v_ok, 'permisos');
end;
$$;

select test_id, passed, detail from ols_results order by test_id;

rollback;
