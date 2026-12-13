-- =============================================================================
-- Propósito: pruebas de la migración 20261214120000 (kitchen_settings: «platos al mes»).
-- Cómo ejecutar: node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test kitchen_verdict
-- Resultado esperado: todas las filas de kv_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK.
-- =============================================================================

begin;

create temporary table kv_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_a  uuid := 'fc000000-0000-4000-8000-000000000001';
  v_b  uuid := 'fc000000-0000-4000-8000-000000000002';
  v_ua uuid := 'fc000000-0000-4000-8000-0000000000a1';
  v_ub uuid := 'fc000000-0000-4000-8000-0000000000b1';
  v_ok boolean;
  v_n  integer;
  v_now timestamptz := now();
begin
  insert into public.tenants (id, slug, name, country_code, status, catalog_source)
  values (v_a, 'kv-a', 'Kv a', 'EC', 'active', 'panel'),
         (v_b, 'kv-b', 'Kv b', 'EC', 'active', 'panel');

  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values
    ('00000000-0000-0000-0000-000000000000', v_ua, 'authenticated', 'authenticated', 'kv-a@ejemplo.com',
     extensions.crypt('x', extensions.gen_salt('bf')), v_now, '{}'::jsonb, '{}'::jsonb, v_now, v_now),
    ('00000000-0000-0000-0000-000000000000', v_ub, 'authenticated', 'authenticated', 'kv-b@ejemplo.com',
     extensions.crypt('x', extensions.gen_salt('bf')), v_now, '{}'::jsonb, '{}'::jsonb, v_now, v_now);
  insert into public.tenant_members (tenant_id, user_id, role)
  values (v_a, v_ua, 'owner'), (v_b, v_ub, 'owner');

  insert into public.kitchen_settings (tenant_id, monthly_dishes_estimate)
  values (v_a, 900), (v_b, 400);

  -- KV1: la API no escribe; solo lee.
  begin
    insert into kv_results values ('KV1',
      not has_table_privilege('anon', 'public.kitchen_settings', 'select')
      and has_table_privilege('authenticated', 'public.kitchen_settings', 'select')
      and not has_table_privilege('authenticated', 'public.kitchen_settings', 'insert,update,delete'),
      'permisos de lectura/escritura');
  end;

  -- KV2: el miembro lee SU fila y no la de otro negocio.
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', v_ua, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    select count(*) into v_n from public.kitchen_settings;
    v_ok := v_n = 1 and (select monthly_dishes_estimate from public.kitchen_settings) = 900;
    execute 'reset role';
    insert into kv_results values ('KV2', v_ok, format('filas vistas por A = %s', v_n));
  end;

  -- KV3: la estimación debe estar entre 1 y 1 000 000.
  begin
    v_ok := true;
    begin update public.kitchen_settings set monthly_dishes_estimate = 0 where tenant_id = v_a; v_ok := false; exception when check_violation then null; end;
    begin update public.kitchen_settings set monthly_dishes_estimate = 1000001 where tenant_id = v_a; v_ok := false; exception when check_violation then null; end;
    insert into kv_results values ('KV3', v_ok, 'check de rango');
  end;

  -- KV4: borrar el negocio borra su fila.
  begin
    delete from public.tenants where id = v_b;
    select count(*) into v_n from public.kitchen_settings where tenant_id = v_b;
    insert into kv_results values ('KV4', v_n = 0, format('restos = %s', v_n));
  end;
end;
$$;

select test_id, passed, detail from kv_results order by test_id;

rollback;
