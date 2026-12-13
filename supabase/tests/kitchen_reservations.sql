-- =============================================================================
-- Propósito: pruebas de la migración 20261215120000 (reservas de Mi Cocina).
-- Cómo ejecutar: node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test kitchen_reservations
-- Resultado esperado: todas las filas de kr_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK.
-- =============================================================================

begin;

create temporary table kr_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_a  uuid := 'fd000000-0000-4000-8000-000000000001';
  v_b  uuid := 'fd000000-0000-4000-8000-000000000002';
  v_ua uuid := 'fd000000-0000-4000-8000-0000000000a1';
  v_ub uuid := 'fd000000-0000-4000-8000-0000000000b1';
  v_ok boolean;
  v_n  integer;
  v_now timestamptz := now();
  v_out jsonb;
  v_id  uuid;
begin
  insert into public.tenants (id, slug, name, country_code, status, catalog_source)
  values (v_a, 'kr-a', 'Kr a', 'EC', 'active', 'panel'),
         (v_b, 'kr-b', 'Kr b', 'EC', 'active', 'panel');

  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values
    ('00000000-0000-0000-0000-000000000000', v_ua, 'authenticated', 'authenticated', 'kr-a@ejemplo.com',
     extensions.crypt('x', extensions.gen_salt('bf')), v_now, '{}'::jsonb, '{}'::jsonb, v_now, v_now),
    ('00000000-0000-0000-0000-000000000000', v_ub, 'authenticated', 'authenticated', 'kr-b@ejemplo.com',
     extensions.crypt('x', extensions.gen_salt('bf')), v_now, '{}'::jsonb, '{}'::jsonb, v_now, v_now);
  insert into public.tenant_members (tenant_id, user_id, role)
  values (v_a, v_ua, 'owner'), (v_b, v_ub, 'owner');

  -- Como service_role (owner-api): una del panel y una de la web para A, una para B.
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
  v_out := public.save_kitchen_reservation(v_a, null, 'Ana', '600111222', current_date, '21:00', 4, null, 'panel');
  v_id := (v_out ->> 'id')::uuid;
  perform public.save_kitchen_reservation(v_a, null, 'Web Luis', '+34600111222', current_date, '20:30', 2, 'ventana', 'web');
  perform public.save_kitchen_reservation(v_b, null, 'Otra', '600333444', current_date, '14:00', 2, null, 'panel');

  -- KR1: permisos: la API solo lee; las funciones solo las ejecuta service_role.
  begin
    insert into kr_results values ('KR1',
      not has_table_privilege('anon', 'public.kitchen_reservations', 'select')
      and has_table_privilege('authenticated', 'public.kitchen_reservations', 'select')
      and not has_table_privilege('authenticated', 'public.kitchen_reservations', 'insert,update,delete')
      and not has_function_privilege('authenticated', 'public.save_kitchen_reservation(uuid,uuid,text,text,date,text,integer,text,text)', 'execute')
      and not has_function_privilege('authenticated', 'public.set_kitchen_reservation_status(uuid,uuid,text)', 'execute')
      and has_function_privilege('service_role', 'public.save_kitchen_reservation(uuid,uuid,text,text,date,text,integer,text,text)', 'execute'),
      'permisos');
  end;

  -- KR2: el miembro lee las de su negocio y no las de otro.
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', v_ua, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    select count(*) into v_n from public.kitchen_reservations;
    v_ok := v_n = 2 and not exists (select 1 from public.kitchen_reservations where tenant_id = v_b);
    execute 'reset role';
    perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
    insert into kr_results values ('KR2', v_ok, format('filas vistas por A = %s', v_n));
  end;

  -- KR3: desde el panel nace confirmada; desde la web, pendiente.
  begin
    select status = 'confirmada' and source = 'panel' into v_ok from public.kitchen_reservations where id = v_id;
    v_ok := v_ok and exists (select 1 from public.kitchen_reservations
      where tenant_id = v_a and source = 'web' and status = 'pendiente');
    insert into kr_results values ('KR3', v_ok, 'estado inicial según el origen');
  end;

  -- KR4: la hora 25:00 falla (check).
  begin
    v_ok := false;
    begin
      perform public.save_kitchen_reservation(v_a, null, 'X', '600111222', current_date, '25:00', 2, null, 'panel');
    exception when check_violation then v_ok := true; end;
    insert into kr_results values ('KR4', v_ok, 'hora inválida');
  end;

  -- KR5: personas fuera de 1..50 falla.
  begin
    v_ok := true;
    begin perform public.save_kitchen_reservation(v_a, null, 'X', '600111222', current_date, '21:00', 0, null, 'panel'); v_ok := false; exception when check_violation then null; end;
    begin perform public.save_kitchen_reservation(v_a, null, 'X', '600111222', current_date, '21:00', 51, null, 'panel'); v_ok := false; exception when check_violation then null; end;
    insert into kr_results values ('KR5', v_ok, 'rango de personas');
  end;

  -- KR6: cambiar estado; estado inválido falla; id ajeno → not_found.
  begin
    v_out := public.set_kitchen_reservation_status(v_a, v_id, 'llego');
    v_ok := v_out ->> 'status' = 'saved'
      and (select status from public.kitchen_reservations where id = v_id) = 'llego';
    v_out := public.set_kitchen_reservation_status(v_b, v_id, 'cancelada');
    v_ok := v_ok and v_out ->> 'status' = 'not_found'
      and (select status from public.kitchen_reservations where id = v_id) = 'llego';
    begin perform public.set_kitchen_reservation_status(v_a, v_id, 'volando'); v_ok := false; exception when check_violation then null; end;
    insert into kr_results values ('KR6', v_ok, 'cambio de estado');
  end;

  -- KR7: editar una reserva conserva su estado y origen; id ajeno → not_found.
  begin
    v_out := public.save_kitchen_reservation(v_a, v_id, 'Ana María', '600111222', current_date, '21:30', 5, 'cumple', 'panel');
    v_ok := v_out ->> 'status' = 'saved'
      and (select status || name || time from public.kitchen_reservations where id = v_id) = 'llegoAna María21:30';
    v_out := public.save_kitchen_reservation(v_b, v_id, 'Hack', '600111222', current_date, '21:30', 5, null, 'panel');
    v_ok := v_ok and v_out ->> 'status' = 'not_found';
    insert into kr_results values ('KR7', v_ok, 'edición');
  end;

  -- KR8: borrar el negocio borra sus reservas.
  begin
    delete from public.tenants where id = v_b;
    select count(*) into v_n from public.kitchen_reservations where tenant_id = v_b;
    insert into kr_results values ('KR8', v_n = 0, format('restos = %s', v_n));
  end;
end;
$$;

select test_id, passed, detail from kr_results order by test_id;

rollback;
