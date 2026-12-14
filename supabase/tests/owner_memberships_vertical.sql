-- =============================================================================
-- Propósito: prueba de la migración 20261213130000 (owner_memberships devuelve el rubro).
-- Cómo ejecutar: node ops/run-sql-tests.mjs (CI).
-- Resultado esperado: todas las filas de omv_results con passed = true.
-- =============================================================================

begin;

create temporary table omv_results (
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
  v_now timestamptz := now();
  v_ra text;
  v_rb text;
begin
  insert into public.tenants (id, slug, name, country_code, status, branding)
  values (v_a, 'omv-a', 'Omv a', 'EC', 'active', '{"template_id":"restaurante"}'::jsonb),
         (v_b, 'omv-b', 'Omv b', 'EC', 'active', '{}'::jsonb);

  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values
    ('00000000-0000-0000-0000-000000000000', v_ua, 'authenticated', 'authenticated', 'omv-a@ejemplo.com',
     extensions.crypt('x', extensions.gen_salt('bf')), v_now, '{}'::jsonb, '{}'::jsonb, v_now, v_now),
    ('00000000-0000-0000-0000-000000000000', v_ub, 'authenticated', 'authenticated', 'omv-b@ejemplo.com',
     extensions.crypt('x', extensions.gen_salt('bf')), v_now, '{}'::jsonb, '{}'::jsonb, v_now, v_now);
  insert into public.tenant_members (tenant_id, user_id, role)
  values (v_a, v_ua, 'owner'), (v_b, v_ub, 'owner');

  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);

  select m ->> 'template_id' into v_ra from public.owner_memberships(v_ua) as m;
  select m ->> 'template_id' into v_rb from public.owner_memberships(v_ub) as m;

  insert into omv_results values ('OMV1', v_ra = 'restaurante', format('rubro A = %s', coalesce(v_ra, 'null')));
  insert into omv_results values ('OMV2', v_rb is null, format('rubro B = %s', coalesce(v_rb, 'null')));
end;
$$;

select test_id, passed, detail from omv_results order by test_id;

rollback;
