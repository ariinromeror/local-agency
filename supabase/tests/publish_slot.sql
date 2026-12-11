-- =============================================================================
-- Propósito: pruebas de public.claim_publish_slot() (T17 / auditoría V-09).
-- Cómo ejecutar: SQL Editor del proyecto de desarrollo, o
--   node --env-file=.env.local ops/apply-migrations.mjs --test publish_slot
-- Resultado esperado: todas las filas de s_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: no persiste nada. Sin claves ni contraseñas.
-- =============================================================================

begin;

create temporary table s_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_new    uuid := 'a1000000-0000-4000-8000-000000000001'; -- sin fila de estado
  v_idle   uuid := 'a1000000-0000-4000-8000-000000000002'; -- fila sin ejecución
  v_done   uuid := 'a1000000-0000-4000-8000-000000000003'; -- última ejecución terminada
  v_busy   uuid := 'a1000000-0000-4000-8000-000000000004'; -- ejecución reciente en curso
  v_stale  uuid := 'a1000000-0000-4000-8000-000000000005'; -- en curso pero caducada
  v_now    timestamptz := timezone('utc', now());
  v_stale_before timestamptz := timezone('utc', now()) - interval '30 minutes';
  v_state  jsonb;
  v_ok boolean;
  v_row public.tenant_publish_state;
  v_before jsonb;
begin
  insert into public.tenants (id, slug, name, country_code, status)
  select x.id, x.slug, 'Slot', 'EC', 'active'
  from (values (v_new,'slot-new'),(v_idle,'slot-idle'),(v_done,'slot-done'),
               (v_busy,'slot-busy'),(v_stale,'slot-stale')) as x(id, slug);

  v_state := jsonb_build_object(
    'version', 1, 'published', null, 'published_at', null,
    'pending', '[{"field":"direccion"},{"field":"precio"}]'::jsonb,
    'checked_at', to_char(v_now, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'check_error', null,
    'run', jsonb_build_object('publish_id','pid-new','status','queued',
      'started_at', to_char(v_now, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));

  insert into public.tenant_publish_state (tenant_id, state, run_status)
  values
    (v_idle,  '{"version":1,"pending":[],"run":null}', null),
    (v_done,  '{"version":1,"pending":[],"run":{"status":"success"}}', 'success'),
    (v_busy,  jsonb_build_object('version',1,'pending','[]'::jsonb,'run',
        jsonb_build_object('publish_id','pid-old','status','in_progress',
          'started_at', to_char(v_now - interval '1 minute', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))), 'in_progress'),
    (v_stale, jsonb_build_object('version',1,'pending','[]'::jsonb,'run',
        jsonb_build_object('publish_id','pid-stale','status','queued',
          'started_at', to_char(v_now - interval '45 minutes', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))), 'queued');

  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- P1: sin fila → la crea y gana.
  begin
    v_ok := public.claim_publish_slot(v_new, v_state, v_stale_before);
    select * into v_row from public.tenant_publish_state where tenant_id = v_new;
    insert into s_results values ('P1',
      v_ok and v_row.run_status = 'queued'
        and v_row.state #>> '{run,publish_id}' = 'pid-new',
      format('gana=%s estado=%s', v_ok, v_row.run_status));
  exception when others then insert into s_results values ('P1', false, 'error: ' || sqlerrm);
  end;

  -- P2: fila sin ejecución → gana y guarda el estado nuevo.
  begin
    v_ok := public.claim_publish_slot(v_idle, v_state, v_stale_before);
    select * into v_row from public.tenant_publish_state where tenant_id = v_idle;
    insert into s_results values ('P2', v_ok and v_row.run_status = 'queued' and v_row.state #>> '{run,publish_id}' = 'pid-new',
      format('gana=%s estado=%s', v_ok, v_row.run_status));
  exception when others then insert into s_results values ('P2', false, 'error: ' || sqlerrm);
  end;

  -- P3: la última ejecución ya terminó → gana.
  begin
    v_ok := public.claim_publish_slot(v_done, v_state, v_stale_before);
    select * into v_row from public.tenant_publish_state where tenant_id = v_done;
    insert into s_results values ('P3', v_ok and v_row.run_status = 'queued', format('gana=%s estado=%s', v_ok, v_row.run_status));
  exception when others then insert into s_results values ('P3', false, 'error: ' || sqlerrm);
  end;

  -- P4: hay una ejecución reciente en curso → pierde y NO toca la fila.
  begin
    select state into v_before from public.tenant_publish_state where tenant_id = v_busy;
    v_ok := public.claim_publish_slot(v_busy, v_state, v_stale_before);
    select * into v_row from public.tenant_publish_state where tenant_id = v_busy;
    insert into s_results values ('P4',
      not v_ok and v_row.state = v_before and v_row.run_status = 'in_progress',
      format('gana=%s (esp false) estado=%s', v_ok, v_row.run_status));
  exception when others then insert into s_results values ('P4', false, 'error: ' || sqlerrm);
  end;

  -- P5: en curso pero caducada (más de 30 min) → gana.
  begin
    v_ok := public.claim_publish_slot(v_stale, v_state, v_stale_before);
    select * into v_row from public.tenant_publish_state where tenant_id = v_stale;
    insert into s_results values ('P5', v_ok and v_row.state #>> '{run,publish_id}' = 'pid-new',
      format('gana=%s publish_id=%s', v_ok, v_row.state #>> '{run,publish_id}'));
  exception when others then insert into s_results values ('P5', false, 'error: ' || sqlerrm);
  end;

  -- P6: segunda llamada seguida sobre el mismo negocio (el "doble clic") → pierde.
  begin
    v_ok := public.claim_publish_slot(v_new, v_state, v_stale_before);
    insert into s_results values ('P6', not v_ok, format('segundo intento gana=%s (esp false)', v_ok));
  exception when others then insert into s_results values ('P6', false, 'error: ' || sqlerrm);
  end;

  -- P7: negocio inexistente → error (la clave foránea lo impide).
  begin
    perform public.claim_publish_slot('a1000000-0000-4000-8000-0000000000ff', v_state, v_stale_before);
    insert into s_results values ('P7', false, 'aceptó un negocio inexistente');
  exception when others then
    insert into s_results values ('P7', sqlerrm not like 'function %', 'error=' || sqlerrm);
  end;

  -- P8: solo service_role.
  perform set_config('request.jwt.claim.role', '', true);
  begin
    perform public.claim_publish_slot(v_idle, v_state, v_stale_before);
    insert into s_results values ('P8', false, 'ejecutó sin ser service_role');
  exception when others then
    insert into s_results values ('P8',
      sqlerrm = 'claim_publish_slot: only service_role may execute'
        and not has_function_privilege('anon', 'public.claim_publish_slot(uuid,jsonb,timestamptz)', 'execute')
        and not has_function_privilege('authenticated', 'public.claim_publish_slot(uuid,jsonb,timestamptz)', 'execute')
        and has_function_privilege('service_role', 'public.claim_publish_slot(uuid,jsonb,timestamptz)', 'execute'),
      'error=' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from s_results order by test_id;

rollback;
