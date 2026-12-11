-- =============================================================================
-- Propósito: pruebas de public.create_order() (T14, ADR 021: pedidos en Supabase primero).
-- Cómo ejecutar: SQL Editor del proyecto de desarrollo, o
--   node --env-file=.env.local ops/apply-migrations.mjs --test orders
-- Resultado esperado: todas las filas de o_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: no persiste nada. Sin claves ni contraseñas.
-- =============================================================================

begin;

create temporary table o_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_ok       uuid := 'e0000000-0000-4000-8000-000000000001'; -- activo, al día
  v_other    uuid := 'e0000000-0000-4000-8000-000000000002'; -- activo, otro negocio
  v_paused   uuid := 'e0000000-0000-4000-8000-000000000003'; -- pausado
  v_now      timestamptz := timezone('utc', now());
  v_items    jsonb := '[
    {"sku":"PAN-01","qty":2,"options":{"tamano":"grande"},"unit_price_minor":350},
    {"sku":"TOR-02","qty":1,"unit_price_minor":1200}
  ]';
  v_res text;
  v_cnt bigint;
  v_cnt2 bigint;
  v_row record;
begin
  insert into public.tenants (id, slug, name, country_code, status, paid_until)
  values
    (v_ok,     'ord-ok',     'Ord ok',     'EC', 'active', v_now + interval '10 days'),
    (v_other,  'ord-other',  'Ord other',  'EC', 'active', v_now + interval '10 days'),
    (v_paused, 'ord-paused', 'Ord paused', 'EC', 'paused', v_now + interval '10 days');

  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- O1: pedido nuevo → 'inserted', con cabecera y líneas correctas (total 2*350+1200 = 1900).
  begin
    v_res := public.create_order(v_ok, 'PED-AAAA0001', '593991111111', 'Ana Pérez',
      'pickup', null, 1900, 'web', v_items);
    select count(*) into v_cnt from public.order_items oi
      join public.orders o on o.id = oi.order_id where o.order_code = 'PED-AAAA0001';
    select * into v_row from public.orders where order_code = 'PED-AAAA0001';
    insert into o_results values ('O1',
      v_res = 'inserted' and v_cnt = 2 and v_row.subtotal_minor = 1900
        and v_row.customer_wa_id = '593991111111' and v_row.buyer_name = 'Ana Pérez'
        and v_row.status = 'recibido' and v_row.source = 'web',
      format('res=%s líneas=%s total=%s estado=%s', v_res, v_cnt, v_row.subtotal_minor, v_row.status));
  exception when others then
    insert into o_results values ('O1', false, 'error: ' || sqlerrm);
  end;

  -- O1b: las opciones y el precio unitario se guardan por línea.
  begin
    select count(*) into v_cnt from public.order_items oi
    where oi.sku = 'PAN-01' and oi.qty = 2 and oi.unit_price_minor = 350
      and oi.options = '{"tamano":"grande"}'::jsonb;
    select count(*) into v_cnt2 from public.order_items oi
    where oi.sku = 'TOR-02' and oi.unit_price_minor = 1200 and oi.options = '{}'::jsonb;
    insert into o_results values ('O1b', v_cnt = 1 and v_cnt2 = 1,
      format('PAN-01 con opciones=%s, TOR-02 sin opciones=%s', v_cnt, v_cnt2));
  exception when others then
    insert into o_results values ('O1b', false, 'error: ' || sqlerrm);
  end;

  -- O2: mismo código en el mismo negocio → 'duplicate' y no se duplica nada (ni las líneas).
  begin
    v_res := public.create_order(v_ok, 'PED-AAAA0001', '593991111111', 'Ana Pérez',
      'pickup', null, 1900, 'web', v_items);
    select count(*) into v_cnt from public.orders where order_code = 'PED-AAAA0001';
    select count(*) into v_cnt2 from public.order_items oi
      join public.orders o on o.id = oi.order_id where o.order_code = 'PED-AAAA0001';
    insert into o_results values ('O2', v_res = 'duplicate' and v_cnt = 1 and v_cnt2 = 2,
      format('res=%s pedidos=%s (esp 1) líneas=%s (esp 2)', v_res, v_cnt, v_cnt2));
  exception when others then
    insert into o_results values ('O2', false, 'error: ' || sqlerrm);
  end;

  -- O3: el mismo código en otro negocio es otro pedido.
  begin
    v_res := public.create_order(v_other, 'PED-AAAA0001', '593992222222', 'Luis',
      'pickup', null, 1900, 'web', v_items);
    select count(*) into v_cnt from public.orders where order_code = 'PED-AAAA0001';
    insert into o_results values ('O3', v_res = 'inserted' and v_cnt = 2,
      format('res=%s pedidos con ese código=%s (esp 2)', v_res, v_cnt));
  exception when others then
    insert into o_results values ('O3', false, 'error: ' || sqlerrm);
  end;

  -- O4: a domicilio con dirección se guarda; la dirección queda en el pedido.
  begin
    v_res := public.create_order(v_ok, 'PED-AAAA0002', '593991111111', 'Ana Pérez',
      'delivery', 'Calle 5 y Av. 10', 1900, 'web', v_items);
    select delivery_address, fulfillment_method into v_row
      from public.orders where order_code = 'PED-AAAA0002' and tenant_id = v_ok;
    insert into o_results values ('O4',
      v_res = 'inserted' and v_row.delivery_address = 'Calle 5 y Av. 10'
        and v_row.fulfillment_method = 'delivery',
      format('res=%s dirección=%s', v_res, v_row.delivery_address));
  exception when others then
    insert into o_results values ('O4', false, 'error: ' || sqlerrm);
  end;

  -- O5: negocio pausado → excepción y no se guarda nada.
  begin
    perform public.create_order(v_paused, 'PED-AAAA0003', '593993333333', 'Pau',
      'pickup', null, 1900, 'web', v_items);
    insert into o_results values ('O5', false, 'aceptó un pedido de un negocio pausado');
  exception when others then
    select count(*) into v_cnt from public.orders where tenant_id = v_paused;
    insert into o_results values ('O5',
      sqlerrm = 'create_order: tenant not enabled' and v_cnt = 0,
      format('error=%s pedidos=%s (esp 0)', sqlerrm, v_cnt));
  end;

  -- O6: negocio inexistente.
  begin
    perform public.create_order('e0000000-0000-4000-8000-0000000000ff', 'PED-AAAA0004',
      '593994444444', 'X', 'pickup', null, 1900, 'web', v_items);
    insert into o_results values ('O6', false, 'aceptó un negocio inexistente');
  exception when others then
    insert into o_results values ('O6', sqlerrm = 'create_order: tenant not found', 'error=' || sqlerrm);
  end;

  -- O7: atomicidad: una línea inválida (qty 0) deshace TAMBIÉN la cabecera del pedido.
  begin
    perform public.create_order(v_ok, 'PED-AAAA0005', '593995555555', 'Atom',
      'pickup', null, 1200,
      'web', '[{"sku":"PAN-01","qty":0,"unit_price_minor":350},{"sku":"TOR-02","qty":1,"unit_price_minor":1200}]');
    insert into o_results values ('O7', false, 'aceptó una línea con qty 0');
  exception when others then
    select count(*) into v_cnt from public.orders where order_code = 'PED-AAAA0005';
    insert into o_results values ('O7', v_cnt = 0 and sqlerrm not like 'function %',
      format('pedidos sin líneas tras el fallo=%s (esp 0); error=%s', v_cnt, sqlerrm));
  end;

  -- O8: a domicilio sin dirección → excepción y nada guardado.
  begin
    perform public.create_order(v_ok, 'PED-AAAA0006', '593996666666', 'Sin dir',
      'delivery', null, 1900, 'web', v_items);
    insert into o_results values ('O8', false, 'aceptó delivery sin dirección');
  exception when others then
    select count(*) into v_cnt from public.orders where order_code = 'PED-AAAA0006';
    insert into o_results values ('O8', v_cnt = 0 and sqlerrm not like 'function %',
      format('pedidos=%s (esp 0); error=%s', v_cnt, sqlerrm));
  end;

  -- O9: el total debe coincidir con las líneas.
  begin
    perform public.create_order(v_ok, 'PED-AAAA0007', '593997777777', 'Total',
      'pickup', null, 1, 'web', v_items);
    insert into o_results values ('O9', false, 'aceptó un total que no cuadra');
  exception when others then
    select count(*) into v_cnt from public.orders where order_code = 'PED-AAAA0007';
    insert into o_results values ('O9',
      sqlerrm = 'create_order: subtotal_minor does not match the items' and v_cnt = 0,
      format('error=%s pedidos=%s', sqlerrm, v_cnt));
  end;

  -- O10: sin lista de líneas.
  begin
    perform public.create_order(v_ok, 'PED-AAAA0008', '593998888888', 'Vacío',
      'pickup', null, 0, 'web', '[]');
    insert into o_results values ('O10', false, 'aceptó un pedido sin líneas');
  exception when others then
    insert into o_results values ('O10', sqlerrm like 'create_order:%', 'error=' || sqlerrm);
  end;

  -- O11: solo la clave de servicio la ejecuta (ni con el claim vacío, ni los roles de la API).
  perform set_config('request.jwt.claim.role', '', true);
  begin
    perform public.create_order(v_ok, 'PED-AAAA0009', '593999999999', 'Sin rol',
      'pickup', null, 1900, 'web', v_items);
    insert into o_results values ('O11', false, 'ejecutó sin ser service_role');
  exception when others then
    insert into o_results values ('O11',
      sqlerrm = 'create_order: only service_role may execute'
        and not has_function_privilege('anon', 'public.create_order(uuid,text,text,text,text,text,integer,text,jsonb)', 'execute')
        and not has_function_privilege('authenticated', 'public.create_order(uuid,text,text,text,text,text,integer,text,jsonb)', 'execute')
        and has_function_privilege('service_role', 'public.create_order(uuid,text,text,text,text,text,integer,text,jsonb)', 'execute'),
      'error=' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from o_results order by test_id;

rollback;
