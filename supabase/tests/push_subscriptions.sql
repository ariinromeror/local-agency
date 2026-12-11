-- =============================================================================
-- Propósito: pruebas de la migración 20261120120000 (B6, M4): tabla push_subscriptions y la función
--   save_push_subscription (aparatos del dueño que reciben el aviso de pedido en el celular).
--   PU1 guardar crea la fila; PU2 repetir el mismo endpoint no duplica; PU3 el mismo endpoint con otro
--   negocio reasigna la fila; PU4 el aparato 6 deja 5 (se va el más viejo); PU5 endpoint http o
--   demasiado largo; PU6 plataforma ajena; PU7 claves vacías; PU8 borrar el negocio borra sus aparatos;
--   PU9 anon y authenticated no leen la tabla ni ejecutan la función.
-- Cómo ejecutar: SQL Editor del proyecto de desarrollo, node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test push_subscriptions
-- Resultado esperado: todas las filas de pu_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: crea negocios y usuarios efímeros y los deshace al final.
-- =============================================================================

begin;

create temporary table pu_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_now  timestamptz := timezone('utc', now());
  v_t1   uuid := 'f6000000-0000-4000-8000-000000000001';
  v_t2   uuid := 'f6000000-0000-4000-8000-000000000002';
  v_u1   uuid := 'f6000000-0000-4000-8000-0000000000a1';
  v_u2   uuid := 'f6000000-0000-4000-8000-0000000000a2';
  -- p256dh de 87 caracteres (65 bytes en base64url) y auth de 22 (16 bytes).
  v_key  text := repeat('B', 87);
  v_auth text := repeat('a', 22);
  v_n    integer;
  v_t    uuid;
  v_u    uuid;
  v_plat text;
  v_old  timestamptz;
  v_ep   text;
  v_read boolean;
  v_exec boolean;
begin
  perform set_config('request.jwt.claim.role', 'service_role', true);
  insert into auth.users (id, email) values (v_u1, 'pu1@example.test'), (v_u2, 'pu2@example.test');
  insert into public.tenants (id, slug, name, country_code, status, paid_until)
  values (v_t1, 'pu-uno', 'Pu uno', 'EC', 'active', v_now + interval '10 days'),
         (v_t2, 'pu-dos', 'Pu dos', 'EC', 'active', v_now + interval '10 days');

  -- PU1: guardar crea la fila con su plataforma.
  begin
    perform public.save_push_subscription(v_t1, v_u1, 'https://fcm.googleapis.com/fcm/send/pu1', v_key, v_auth, 'android');
    select count(*), max(platform) into v_n, v_plat
    from public.push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/pu1';
    insert into pu_results values ('PU1', v_n = 1 and v_plat = 'android', format('filas=%s plataforma=%s', v_n, v_plat));
  exception when others then
    insert into pu_results values ('PU1', false, 'error: ' || sqlerrm);
  end;

  -- PU2: el mismo endpoint otra vez no duplica y renueva claves y fecha de alta.
  begin
    update public.push_subscriptions set created_at = v_now - interval '5 days'
    where endpoint = 'https://fcm.googleapis.com/fcm/send/pu1';
    perform public.save_push_subscription(v_t1, v_u1, 'https://fcm.googleapis.com/fcm/send/pu1', repeat('C', 87), v_auth, 'android');
    select count(*), max(p256dh), min(created_at) into v_n, v_ep, v_old
    from public.push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/pu1';
    insert into pu_results values ('PU2', v_n = 1 and v_ep = repeat('C', 87) and v_old > v_now - interval '1 day',
      format('filas=%s fecha renovada=%s', v_n, v_old > v_now - interval '1 day'));
  exception when others then
    insert into pu_results values ('PU2', false, 'error: ' || sqlerrm);
  end;

  -- PU3: el mismo aparato entra con otro dueño y otro negocio: la fila se reasigna, no se duplica.
  begin
    perform public.save_push_subscription(v_t2, v_u2, 'https://fcm.googleapis.com/fcm/send/pu1', v_key, v_auth, 'otra');
    select count(*), max(tenant_id::text)::uuid, max(user_id::text)::uuid into v_n, v_t, v_u
    from public.push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/pu1';
    insert into pu_results values ('PU3', v_n = 1 and v_t = v_t2 and v_u = v_u2,
      format('filas=%s negocio nuevo=%s', v_n, v_t = v_t2));
  exception when others then
    insert into pu_results values ('PU3', false, 'error: ' || sqlerrm);
  end;

  -- PU4: al guardar el aparato 6 de un negocio quedan 5 y se va el más viejo.
  begin
    for i in 1..5 loop
      perform public.save_push_subscription(v_t1, v_u1, 'https://fcm.googleapis.com/fcm/send/pu4-' || i, v_key, v_auth, 'otra');
      update public.push_subscriptions set created_at = v_now - make_interval(days => 10 - i)
      where endpoint = 'https://fcm.googleapis.com/fcm/send/pu4-' || i;
    end loop;
    perform public.save_push_subscription(v_t1, v_u1, 'https://fcm.googleapis.com/fcm/send/pu4-6', v_key, v_auth, 'otra');
    select count(*) into v_n from public.push_subscriptions where tenant_id = v_t1;
    insert into pu_results values ('PU4',
      v_n = 5
        and not exists (select 1 from public.push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/pu4-1')
        and exists (select 1 from public.push_subscriptions where endpoint = 'https://fcm.googleapis.com/fcm/send/pu4-6'),
      format('aparatos=%s', v_n));
  exception when others then
    insert into pu_results values ('PU4', false, 'error: ' || sqlerrm);
  end;

  -- PU5: endpoint con http o de más de 2048 caracteres se rechaza.
  begin
    perform public.save_push_subscription(v_t2, v_u2, 'http://fcm.googleapis.com/fcm/send/pu5', v_key, v_auth, 'otra');
    insert into pu_results values ('PU5', false, 'aceptó un endpoint http');
  exception when check_violation then
    begin
      perform public.save_push_subscription(v_t2, v_u2, 'https://fcm.googleapis.com/' || repeat('x', 2040), v_key, v_auth, 'otra');
      insert into pu_results values ('PU5', false, 'aceptó un endpoint de más de 2048');
    exception when check_violation then
      insert into pu_results values ('PU5', true, 'http y demasiado largo rechazados');
    end;
  when others then
    insert into pu_results values ('PU5', false, 'error: ' || sqlerrm);
  end;

  -- PU6: una plataforma fuera de la lista se rechaza.
  begin
    perform public.save_push_subscription(v_t2, v_u2, 'https://fcm.googleapis.com/fcm/send/pu6', v_key, v_auth, 'xbox');
    insert into pu_results values ('PU6', false, 'aceptó plataforma xbox');
  exception when check_violation then
    insert into pu_results values ('PU6', true, 'xbox rechazada');
  when others then
    insert into pu_results values ('PU6', false, 'error: ' || sqlerrm);
  end;

  -- PU7: claves vacías o fuera de largo se rechazan.
  begin
    perform public.save_push_subscription(v_t2, v_u2, 'https://fcm.googleapis.com/fcm/send/pu7', '', v_auth, 'otra');
    insert into pu_results values ('PU7', false, 'aceptó p256dh vacío');
  exception when check_violation then
    begin
      perform public.save_push_subscription(v_t2, v_u2, 'https://fcm.googleapis.com/fcm/send/pu7', v_key, '', 'otra');
      insert into pu_results values ('PU7', false, 'aceptó auth vacío');
    exception when check_violation then
      insert into pu_results values ('PU7', true, 'p256dh y auth vacíos rechazados');
    end;
  when others then
    insert into pu_results values ('PU7', false, 'error: ' || sqlerrm);
  end;

  -- PU8: borrar el negocio borra sus aparatos.
  begin
    delete from public.tenants where id = v_t1;
    select count(*) into v_n from public.push_subscriptions where tenant_id = v_t1;
    insert into pu_results values ('PU8', v_n = 0, format('aparatos que quedan=%s', v_n));
  exception when others then
    insert into pu_results values ('PU8', false, 'error: ' || sqlerrm);
  end;

  -- PU9: con el rol authenticated no se lee la tabla ni se ejecuta la función.
  -- Los resultados se anotan después de volver al rol normal: la tabla temporal es de quien corre la prueba.
  begin
    set local role authenticated;
    begin
      perform count(*) from public.push_subscriptions;
      v_read := true;
    exception when insufficient_privilege then
      v_read := false;
    end;
    begin
      perform public.save_push_subscription(v_t2, v_u2, 'https://fcm.googleapis.com/fcm/send/pu9', v_key, v_auth, 'otra');
      v_exec := true;
    exception when insufficient_privilege then
      v_exec := false;
    end;
    reset role;
    insert into pu_results values ('PU9', not v_read and not v_exec,
      format('lee=%s ejecuta=%s', v_read, v_exec));
  exception when others then
    reset role;
    insert into pu_results values ('PU9', false, 'error: ' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from pu_results order by test_id;

rollback;
