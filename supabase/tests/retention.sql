-- =============================================================================
-- Propósito: pruebas de public.purge_retention() (auditoría DB-01/DB-02).
-- Cómo ejecutar: SQL Editor del proyecto de desarrollo, o
--   node --env-file=.env.local ops/apply-migrations.mjs --test retention
-- Resultado esperado: todas las filas de t_results con passed = true.
-- R10-R12 exigen la extensión pg_cron (Supabase: Database > Extensions) y la migración schedule_retention.
-- Todo corre dentro de BEGIN/ROLLBACK: no persiste nada. Sin claves ni contraseñas.
-- =============================================================================

begin;

create temporary table t_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_active  uuid := 'c0000000-0000-4000-8000-000000000001';
  v_old     uuid := 'c0000000-0000-4000-8000-000000000002'; -- cancelado hace 61 días
  v_recent  uuid := 'c0000000-0000-4000-8000-000000000003'; -- cancelado hace 10 días
  v_now     timestamptz := timezone('utc', now());
  v_row     record;
  v_a bigint;
  v_b bigint;
begin
  -- ---------------------------------------------------------------------------
  -- Datos de prueba
  -- ---------------------------------------------------------------------------
  insert into public.tenants (id, slug, name, country_code, status, created_at, updated_at)
  values
    (v_active, 'ret-active', 'Ret activo',   'EC', 'active',   v_now - interval '200 days', v_now - interval '100 days'),
    (v_old,    'ret-old',    'Ret viejo',    'EC', 'canceled', v_now - interval '200 days', v_now - interval '61 days'),
    (v_recent, 'ret-recent', 'Ret reciente', 'EC', 'canceled', v_now - interval '200 days', v_now - interval '10 days');

  insert into public.inbound_events (tenant_id, provider_event_id, payload, status, created_at)
  values
    (v_active, 'e-act-old', '{"from":"593990000001"}', 'processed', v_now - interval '31 days'),
    (v_active, 'e-act-new', '{"from":"593990000001"}', 'processed', v_now - interval '5 days'),
    (v_old,    'e-old-new', '{"from":"593990000002"}', 'processed', v_now - interval '5 days'),
    (v_recent, 'e-rec-new', '{"from":"593990000003"}', 'processed', v_now - interval '5 days');

  insert into public.error_log (tenant_id, action, created_at)
  values
    (null, 'err-old', v_now - interval '91 days'),
    (null, 'err-new', v_now - interval '89 days');

  insert into public.audit_log (tenant_id, actor, action, created_at)
  values (v_active, 'operator', 'audit-old', v_now - interval '200 days');

  insert into public.messages (tenant_id, direction, wa_message_id, kind, body_redacted, created_at)
  values
    (v_active, 'inbound', 'wa-old', 'text', 'hola', v_now - interval '31 days'),
    (v_active, 'inbound', 'wa-new', 'text', 'hola', v_now - interval '5 days');

  insert into public.orders (tenant_id, order_code, customer_wa_id, subtotal_minor, source,
                             buyer_name, fulfillment_method, delivery_address, created_at)
  values
    (v_active, 'PED-ACT00001', '593990000001', 1000, 'web', 'Ana Activa',    'pickup',   null,                 v_now - interval '70 days'),
    (v_old,    'PED-OLD00001', '593990000002', 1500, 'web', 'Omar Viejo',    'delivery', 'Calle 5 y Av. 10',   v_now - interval '70 days'),
    (v_recent, 'PED-REC00001', '593990000003', 2000, 'web', 'Rita Reciente', 'delivery', 'Calle 9 y Av. 2',    v_now - interval '20 days');

  -- ---------------------------------------------------------------------------
  -- Ejecutar la purga
  -- ---------------------------------------------------------------------------
  perform public.purge_retention();

  -- R1: inbound_events de más de 30 días se borran; los recientes de un negocio activo, no.
  select count(*) filter (where provider_event_id = 'e-act-old'),
         count(*) filter (where provider_event_id = 'e-act-new')
  into v_a, v_b
  from public.inbound_events where tenant_id = v_active;
  insert into t_results values ('R1', v_a = 0 and v_b = 1,
    format('act: viejo=%s (esp 0), reciente=%s (esp 1)', v_a, v_b));

  -- R2: de un negocio cancelado hace más de 60 días se borran sus inbound_events aunque sean
  --     recientes; los de uno cancelado hace menos de 60 días se conservan.
  select count(*) into v_a from public.inbound_events where tenant_id = v_old;
  select count(*) into v_b from public.inbound_events where tenant_id = v_recent;
  insert into t_results values ('R2', v_a = 0 and v_b = 1,
    format('cancelado>60d=%s (esp 0), cancelado<60d=%s (esp 1)', v_a, v_b));

  -- R3: error_log de más de 90 días se borra; el de 89 días, no.
  select count(*) filter (where action = 'err-old'),
         count(*) filter (where action = 'err-new')
  into v_a, v_b
  from public.error_log where action in ('err-old', 'err-new');
  insert into t_results values ('R3', v_a = 0 and v_b = 1,
    format('viejo=%s (esp 0), reciente=%s (esp 1)', v_a, v_b));

  -- R4: el pedido de un negocio cancelado hace más de 60 días queda anonimizado,
  --     sin borrar la fila (código y total se conservan).
  select * into v_row from public.orders where order_code = 'PED-OLD00001';
  insert into t_results values ('R4',
    v_row.id is not null
      and v_row.buyer_name = 'Anónimo'
      and v_row.customer_wa_id = 'anon'
      and v_row.delivery_address is null
      and v_row.fulfillment_method = 'pickup'
      and v_row.subtotal_minor = 1500,
    format('nombre=%s wa=%s dirección=%s método=%s total=%s',
      v_row.buyer_name, v_row.customer_wa_id, v_row.delivery_address,
      v_row.fulfillment_method, v_row.subtotal_minor));

  -- R5: pedidos de un negocio activo y de uno cancelado hace menos de 60 días, intactos.
  select * into v_row from public.orders where order_code = 'PED-ACT00001';
  v_a := case when v_row.buyer_name = 'Ana Activa' and v_row.customer_wa_id = '593990000001' then 1 else 0 end;
  select * into v_row from public.orders where order_code = 'PED-REC00001';
  v_b := case when v_row.buyer_name = 'Rita Reciente' and v_row.delivery_address = 'Calle 9 y Av. 2'
                    and v_row.fulfillment_method = 'delivery' then 1 else 0 end;
  insert into t_results values ('R5', v_a = 1 and v_b = 1,
    format('activo intacto=%s, cancelado<60d intacto=%s', v_a, v_b));

  -- R6: audit_log no se purga.
  select count(*) into v_a from public.audit_log where action = 'audit-old';
  insert into t_results values ('R6', v_a = 1, format('audit_log antiguo=%s (esp 1)', v_a));

  -- R7: se mantiene el comportamiento anterior: messages de más de 30 días se borran.
  select count(*) filter (where wa_message_id = 'wa-old'),
         count(*) filter (where wa_message_id = 'wa-new')
  into v_a, v_b
  from public.messages where tenant_id = v_active;
  insert into t_results values ('R7', v_a = 0 and v_b = 1,
    format('messages viejo=%s (esp 0), reciente=%s (esp 1)', v_a, v_b));

  -- R8: idempotente: una segunda ejecución no falla y deja el mismo estado.
  perform public.purge_retention();
  select count(*) into v_a from public.orders
  where order_code = 'PED-OLD00001' and buyer_name = 'Anónimo' and customer_wa_id = 'anon';
  select count(*) into v_b from public.orders where tenant_id in (v_active, v_old, v_recent);
  insert into t_results values ('R8', v_a = 1 and v_b = 3,
    format('anonimizado=%s (esp 1), pedidos totales=%s (esp 3)', v_a, v_b));

  -- R9: solo el dueño o el backend la ejecutan; anon y authenticated, no.
  insert into t_results values ('R9',
    not has_function_privilege('anon', 'public.purge_retention()', 'execute')
      and not has_function_privilege('authenticated', 'public.purge_retention()', 'execute'),
    format('anon=%s authenticated=%s (esperado false/false)',
      has_function_privilege('anon', 'public.purge_retention()', 'execute'),
      has_function_privilege('authenticated', 'public.purge_retention()', 'execute')));

  -- ---------------------------------------------------------------------------
  -- Programación (T09 / DB-01): pg_cron ejecuta la purga a diario.
  -- ---------------------------------------------------------------------------
  -- R10: existe exactamente un trabajo con ese nombre.
  select count(*) into v_a from cron.job where jobname = 'purge-retention-daily';
  insert into t_results values ('R10', v_a = 1,
    format('trabajos purge-retention-daily=%s (esp 1)', v_a));

  -- R11: a diario a las 03:17 UTC, activo, y llama a la función con nombre completo.
  select * into v_row from cron.job where jobname = 'purge-retention-daily';
  insert into t_results values ('R11',
    v_row.jobid is not null
      and v_row.schedule = '17 3 * * *'
      and v_row.active
      and v_row.command = 'select public.purge_retention();',
    format('schedule=%s active=%s command=%s', v_row.schedule, v_row.active, v_row.command));

  -- R12: el comando programado se ejecuta sin error (tal como lo lanzaría pg_cron).
  begin
    execute v_row.command;
    insert into t_results values ('R12', true, 'el comando programado se ejecutó sin error');
  exception when others then
    insert into t_results values ('R12', false, 'error al ejecutar el comando programado: ' || sqlerrm);
  end;
end;
$$;

select * from t_results order by test_id;

rollback;
