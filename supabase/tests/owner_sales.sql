-- =============================================================================
-- Propósito: pruebas de public.owner_sales (semana corta del panel, bloque 2): ventas del negocio
--   por día, con la zona horaria del negocio. Venta = pedido con status <> 'recibido' y
--   confirmed_at no nulo; cuenta el día de confirmed_at.
-- Cómo ejecutar: SQL Editor del proyecto de desarrollo, node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test owner_sales
-- Resultado esperado: todas las filas de os_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: crea negocios y pedidos efímeros y los deshace al final.
-- =============================================================================

begin;

create temporary table os_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

-- Crea un pedido con create_order y luego fija su estado y su momento de confirmación.
create function pg_temp.mk_order(
  p_tenant uuid, p_code text, p_amount integer, p_status text, p_confirmed timestamptz
) returns void
language plpgsql
as $$
begin
  perform public.create_order(p_tenant, p_code, '593991111111', 'Ana', 'pickup', null, p_amount, 'web',
    jsonb_build_array(jsonb_build_object('sku', 'X-1', 'qty', 1, 'unit_price_minor', p_amount)));
  update public.orders set status = p_status::public.order_status, confirmed_at = p_confirmed
  where tenant_id = p_tenant and order_code = p_code;
end;
$$;

do $$
declare
  v_a      uuid := 'f1000000-0000-4000-8000-000000000001';
  v_b      uuid := 'f1000000-0000-4000-8000-000000000002';
  v_now    timestamptz := timezone('utc', now());
  v_from   timestamptz := '2026-11-01 00:00+00';
  v_to     timestamptz := '2026-11-30 00:00+00';
  v_json   jsonb;
  v_days   jsonb;
  v_ok     boolean;
  v_msg    text;
begin
  insert into public.tenants (id, slug, name, country_code, status, paid_until)
  values
    (v_a, 'os-a', 'Os a', 'EC', 'active', v_now + interval '10 days'),
    (v_b, 'os-b', 'Os b', 'EC', 'active', v_now + interval '10 days');

  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- OS1: tres pedidos confirmados (500, 700 y 300) en el rango.
  perform pg_temp.mk_order(v_a, 'PED-OS000001', 500, 'confirmado', '2026-11-10 15:00+00');
  perform pg_temp.mk_order(v_a, 'PED-OS000002', 700, 'confirmado', '2026-11-10 16:00+00');
  perform pg_temp.mk_order(v_a, 'PED-OS000003', 300, 'confirmado', '2026-11-12 16:00+00');
  begin
    v_json := public.owner_sales(v_a, v_from, v_to, 'America/Guayaquil');
    insert into os_results values ('OS1',
      (v_json ->> 'count')::int = 3 and (v_json ->> 'total_minor')::bigint = 1500,
      format('json=%s', v_json));
  exception when others then
    insert into os_results values ('OS1', false, 'error: ' || sqlerrm);
  end;

  -- OS2: el día se cuenta en la zona del negocio (Guayaquil = UTC-5).
  begin
    perform pg_temp.mk_order(v_b, 'PED-OS000011', 100, 'confirmado', '2026-11-11 04:30+00');
    perform pg_temp.mk_order(v_b, 'PED-OS000012', 200, 'confirmado', '2026-11-11 05:30+00');
    v_json := public.owner_sales(v_b, v_from, v_to, 'America/Guayaquil');
    v_days := v_json -> 'days';
    insert into os_results values ('OS2',
      jsonb_array_length(v_days) = 2
        and v_days -> 0 ->> 'day' = '2026-11-11' and (v_days -> 0 ->> 'total_minor')::int = 200
        and v_days -> 1 ->> 'day' = '2026-11-10' and (v_days -> 1 ->> 'total_minor')::int = 100,
      format('days=%s', v_days));
  exception when others then
    insert into os_results values ('OS2', false, 'error: ' || sqlerrm);
  end;

  -- OS5: los pedidos de otro negocio no cuentan (v_a sigue en 3 pedidos y 1500).
  begin
    v_json := public.owner_sales(v_a, v_from, v_to, 'America/Guayaquil');
    insert into os_results values ('OS5',
      (v_json ->> 'count')::int = 3 and (v_json ->> 'total_minor')::bigint = 1500,
      format('json=%s', v_json));
  exception when others then
    insert into os_results values ('OS5', false, 'error: ' || sqlerrm);
  end;

  -- OS3: un pedido recibido no cuenta; uno confirmado sin confirmed_at tampoco.
  begin
    perform pg_temp.mk_order(v_a, 'PED-OS000021', 900, 'recibido', null);
    perform pg_temp.mk_order(v_a, 'PED-OS000022', 900, 'confirmado', null);
    v_json := public.owner_sales(v_a, v_from, v_to, 'America/Guayaquil');
    insert into os_results values ('OS3',
      (v_json ->> 'count')::int = 3 and (v_json ->> 'total_minor')::bigint = 1500,
      format('json=%s', v_json));
  exception when others then
    insert into os_results values ('OS3', false, 'error: ' || sqlerrm);
  end;

  -- OS4: pagado y entregado cuentan.
  begin
    perform pg_temp.mk_order(v_a, 'PED-OS000031', 1000, 'pagado', '2026-11-13 15:00+00');
    perform pg_temp.mk_order(v_a, 'PED-OS000032', 2000, 'entregado', '2026-11-13 16:00+00');
    v_json := public.owner_sales(v_a, v_from, v_to, 'America/Guayaquil');
    insert into os_results values ('OS4',
      (v_json ->> 'count')::int = 5 and (v_json ->> 'total_minor')::bigint = 4500,
      format('json=%s', v_json));
  exception when others then
    insert into os_results values ('OS4', false, 'error: ' || sqlerrm);
  end;

  -- OS6: zona inexistente y rangos inválidos.
  begin
    v_ok := true; v_msg := '';
    begin
      perform public.owner_sales(v_a, v_from, v_to, 'Mars/Olympus');
      v_ok := false; v_msg := 'aceptó zona falsa; ';
    exception when others then
      v_ok := v_ok and sqlerrm like '%invalid timezone%';
      v_msg := v_msg || 'zona: ' || sqlerrm || '; ';
    end;
    begin
      perform public.owner_sales(v_a, v_from, v_from + interval '368 days', 'UTC');
      v_ok := false; v_msg := v_msg || 'aceptó 368 días; ';
    exception when others then
      v_ok := v_ok and sqlerrm like '%invalid range%';
      v_msg := v_msg || '368d: ' || sqlerrm || '; ';
    end;
    begin
      perform public.owner_sales(v_a, v_from, v_from, 'UTC');
      v_ok := false; v_msg := v_msg || 'aceptó to = from; ';
    exception when others then
      v_ok := v_ok and sqlerrm like '%invalid range%';
      v_msg := v_msg || 'to=from: ' || sqlerrm || '; ';
    end;
    begin
      perform public.owner_sales(v_a, null, v_to, 'UTC');
      v_ok := false; v_msg := v_msg || 'aceptó from nulo; ';
    exception when others then
      v_ok := v_ok and sqlerrm like '%invalid range%';
      v_msg := v_msg || 'from nulo: ' || sqlerrm || '; ';
    end;
    insert into os_results values ('OS6', v_ok, v_msg);
  exception when others then
    insert into os_results values ('OS6', false, 'error: ' || sqlerrm);
  end;

  -- OS7: solo service_role; anon y authenticated no tienen permiso de ejecutar.
  begin
    v_ok := true; v_msg := '';
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    begin
      perform public.owner_sales(v_a, v_from, v_to, 'UTC');
      v_ok := false; v_msg := 'authenticated pudo; ';
    exception when others then
      v_ok := v_ok and sqlerrm like '%only service_role may execute%';
    end;
    perform set_config('request.jwt.claim.role', 'anon', true);
    begin
      perform public.owner_sales(v_a, v_from, v_to, 'UTC');
      v_ok := false; v_msg := v_msg || 'anon pudo; ';
    exception when others then
      v_ok := v_ok and sqlerrm like '%only service_role may execute%';
    end;
    perform set_config('request.jwt.claim.role', '', true);
    begin
      perform public.owner_sales(v_a, v_from, v_to, 'UTC');
      v_ok := false; v_msg := v_msg || 'sin rol pudo; ';
    exception when others then
      v_ok := v_ok and sqlerrm like '%only service_role may execute%';
    end;
    perform set_config('request.jwt.claim.role', 'service_role', true);
    v_ok := v_ok
      and not has_function_privilege('anon', 'public.owner_sales(uuid,timestamptz,timestamptz,text)', 'execute')
      and not has_function_privilege('authenticated', 'public.owner_sales(uuid,timestamptz,timestamptz,text)', 'execute');
    insert into os_results values ('OS7', v_ok, 'roles: ' || v_msg);
  exception when others then
    insert into os_results values ('OS7', false, 'error: ' || sqlerrm);
  end;

  -- OS8: sin pedidos en el rango, y un día sin ventas entre dos con ventas no aparece.
  begin
    v_json := public.owner_sales(v_a, '2025-01-01 00:00+00', '2025-02-01 00:00+00', 'UTC');
    v_days := (public.owner_sales(v_a, v_from, v_to, 'UTC')) -> 'days';
    insert into os_results values ('OS8',
      v_json = '{"count": 0, "total_minor": 0, "days": []}'::jsonb
        and jsonb_array_length(v_days) = 3
        and not (v_days @> '[{"day": "2026-11-11"}]'::jsonb),
      format('vacío=%s dias=%s', v_json, v_days));
  exception when others then
    insert into os_results values ('OS8', false, 'error: ' || sqlerrm);
  end;

  -- OS9: confirmed_at = p_from cuenta; confirmed_at = p_to no.
  begin
    perform pg_temp.mk_order(v_b, 'PED-OS000041', 111, 'confirmado', '2027-03-01 00:00+00');
    perform pg_temp.mk_order(v_b, 'PED-OS000042', 222, 'confirmado', '2027-03-02 00:00+00');
    v_json := public.owner_sales(v_b, '2027-03-01 00:00+00', '2027-03-02 00:00+00', 'UTC');
    insert into os_results values ('OS9',
      (v_json ->> 'count')::int = 1 and (v_json ->> 'total_minor')::bigint = 111,
      format('json=%s', v_json));
  exception when others then
    insert into os_results values ('OS9', false, 'error: ' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from os_results order by test_id;

rollback;
