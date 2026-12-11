-- =============================================================================
-- Propósito: pruebas de replace_tenant_owner (B0, migración M3): cambiar el dueño de un negocio
--   quitando a los dueños anteriores en una sola transacción.
-- Cómo ejecutar: SQL Editor del proyecto de desarrollo, node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test replace_tenant_owner
-- Resultado esperado: todas las filas de rt_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: crea negocios y usuarios auth efímeros y los deshace al
-- final. No deja nada persistente. Sin claves ni contraseñas reales (correos .invalid).
-- =============================================================================

begin;

create temporary table rt_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_t1 uuid := 'f1000000-0000-4000-8000-000000000001';
  v_t2 uuid := 'f1000000-0000-4000-8000-000000000002';
  v_t3 uuid := 'f1000000-0000-4000-8000-000000000003';
  v_now timestamptz := timezone('utc', now());
  v_ids uuid[] := array[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  v_a uuid := v_ids[1];
  v_b uuid := v_ids[2];
  v_c uuid := v_ids[3];
  v_d uuid := v_ids[4];
  v_e uuid := v_ids[5];
  v_ea text := 'rt-a-' || replace(v_a::text, '-', '') || '@ejemplo.invalid';
  v_eb text := 'rt-b-' || replace(v_b::text, '-', '') || '@ejemplo.invalid';
  v_ec text := 'rt-c-' || replace(v_c::text, '-', '') || '@ejemplo.invalid';
  v_ed text := 'rt-d-' || replace(v_d::text, '-', '') || '@ejemplo.invalid';
  v_ee text := 'rt-e-' || replace(v_e::text, '-', '') || '@ejemplo.invalid';
  v_res text;
  v_cnt bigint;
  v_fn text := 'public.replace_tenant_owner(uuid, text)';
  v_ok boolean;
  v_i int;
  v_emails text[];
begin
  insert into public.tenants (id, slug, name, country_code, status, paid_until)
  values
    (v_t1, 'rt-uno',  'Rt uno',  'EC', 'active', v_now + interval '10 days'),
    (v_t2, 'rt-dos',  'Rt dos',  'EC', 'active', v_now + interval '10 days'),
    (v_t3, 'rt-tres', 'Rt tres', 'EC', 'active', v_now + interval '10 days');

  v_emails := array[v_ea, v_eb, v_ec, v_ed, v_ee];
  for v_i in 1..5 loop
    insert into auth.users (
      instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
      raw_app_meta_data, raw_user_meta_data, created_at, updated_at
    ) values (
      '00000000-0000-0000-0000-000000000000', v_ids[v_i], 'authenticated', 'authenticated',
      v_emails[v_i], extensions.crypt('not-used', extensions.gen_salt('bf')), v_now,
      '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb,
      v_now + make_interval(secs => v_i), v_now
    );
  end loop;

  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- RT1: permisos.
  begin
    v_ok := not has_function_privilege('anon', v_fn, 'execute')
      and not has_function_privilege('authenticated', v_fn, 'execute')
      and has_function_privilege('service_role', v_fn, 'execute');
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    begin
      perform public.replace_tenant_owner(v_t1, v_eb);
      v_ok := false;
    exception when others then
      v_ok := v_ok and sqlerrm = 'replace_tenant_owner: only service_role may execute';
    end;
    perform set_config('request.jwt.claim.role', 'service_role', true);
    insert into rt_results values ('RT1', v_ok, 'solo service_role');
  end;

  -- RT2: cambia A por B; A conserva su cuenta y puede ligarse a otro negocio.
  begin
    perform public.link_tenant_owner(v_t1, v_ea);
    v_res := public.replace_tenant_owner(v_t1, v_eb);
    v_ok := v_res = 'replaced' and public.tenant_owner_email(v_t1) = v_eb;
    select count(*) into v_cnt from public.owner_memberships(v_a);
    v_ok := v_ok and v_cnt = 0;
    select count(*) into v_cnt from public.owner_memberships(v_b);
    v_ok := v_ok and v_cnt = 1 and public.link_tenant_owner(v_t3, v_ea) = 'linked';
    insert into rt_results values ('RT2', v_ok, 'resultado ' || coalesce(v_res, 'null'));
  exception when others then
    insert into rt_results values ('RT2', false, 'error: ' || sqlerrm);
  end;

  -- RT3: mismo correo con espacios y mayúsculas.
  begin
    v_res := public.replace_tenant_owner(v_t1, '  ' || upper(v_eb) || ' ');
    select count(*) into v_cnt from public.tenant_members where tenant_id = v_t1;
    insert into rt_results values ('RT3', v_res = 'already_linked' and v_cnt = 1,
      'resultado ' || coalesce(v_res, 'null') || ', miembros ' || v_cnt);
  exception when others then
    insert into rt_results values ('RT3', false, 'error: ' || sqlerrm);
  end;

  -- RT4: negocio sin dueño.
  begin
    v_res := public.replace_tenant_owner(v_t2, v_ec);
    insert into rt_results values ('RT4', v_res = 'linked', 'resultado ' || coalesce(v_res, 'null'));
  exception when others then
    insert into rt_results values ('RT4', false, 'error: ' || sqlerrm);
  end;

  -- RT5: correo ya ligado a otro negocio; el dueño actual sigue.
  begin
    begin
      perform public.replace_tenant_owner(v_t1, v_ec);
      v_ok := false;
    exception when others then
      v_ok := sqlerrm = 'replace_tenant_owner: email in use';
    end;
    v_ok := v_ok and public.tenant_owner_email(v_t1) = v_eb;
    insert into rt_results values ('RT5', v_ok, 'dueño sigue siendo B');
  exception when others then
    insert into rt_results values ('RT5', false, 'error: ' || sqlerrm);
  end;

  -- RT6: usuario inexistente, negocio inexistente, correo vacío.
  begin
    v_ok := true;
    begin
      perform public.replace_tenant_owner(v_t1, 'nadie-' || v_ea);
      v_ok := false;
    exception when others then
      v_ok := v_ok and sqlerrm = 'replace_tenant_owner: user not found';
    end;
    begin
      perform public.replace_tenant_owner(gen_random_uuid(), v_ed);
      v_ok := false;
    exception when others then
      v_ok := v_ok and sqlerrm = 'replace_tenant_owner: tenant not found';
    end;
    begin
      perform public.replace_tenant_owner(v_t1, '   ');
      v_ok := false;
    exception when others then
      v_ok := v_ok and sqlerrm = 'replace_tenant_owner: tenant and email are required';
    end;
    select count(*) into v_cnt from public.tenant_members where tenant_id = v_t1;
    v_ok := v_ok and v_cnt = 1 and public.tenant_owner_email(v_t1) = v_eb;
    insert into rt_results values ('RT6', v_ok, 'errores sin tocar nada');
  exception when others then
    insert into rt_results values ('RT6', false, 'error: ' || sqlerrm);
  end;

  -- RT7: negocio con dos dueños (A y D) queda con uno solo (E).
  begin
    perform public.link_tenant_owner(v_t3, v_ed);
    select count(*) into v_cnt from public.tenant_members where tenant_id = v_t3;
    v_ok := v_cnt = 2;
    v_res := public.replace_tenant_owner(v_t3, v_ee);
    select count(*) into v_cnt from public.tenant_members where tenant_id = v_t3;
    v_ok := v_ok and v_res = 'replaced' and v_cnt = 1 and public.tenant_owner_email(v_t3) = v_ee;
    insert into rt_results values ('RT7', v_ok, 'resultado ' || coalesce(v_res, 'null') || ', miembros ' || v_cnt);
  exception when others then
    insert into rt_results values ('RT7', false, 'error: ' || sqlerrm);
  end;

  -- RT8: al reemplazar al dueño se borran sus aparatos de aviso y se conservan los del nuevo.
  begin
    insert into public.push_subscriptions (tenant_id, user_id, endpoint, p256dh, auth)
    values
      (v_t2, v_c, 'https://push.ejemplo.invalid/' || v_c::text, repeat('p', 87), repeat('a', 22)),
      (v_t2, v_d, 'https://push.ejemplo.invalid/' || v_d::text, repeat('p', 87), repeat('a', 22));
    v_res := public.replace_tenant_owner(v_t2, v_ed);
    v_ok := v_res = 'replaced'
      and not exists (select 1 from public.push_subscriptions where tenant_id = v_t2 and user_id = v_c)
      and exists (select 1 from public.push_subscriptions where tenant_id = v_t2 and user_id = v_d);
    insert into rt_results values ('RT8', v_ok, 'resultado ' || coalesce(v_res, 'null'));
  exception when others then
    insert into rt_results values ('RT8', false, 'error: ' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from rt_results order by test_id;

rollback;
