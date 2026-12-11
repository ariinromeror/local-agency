-- =============================================================================
-- Propósito: pruebas de la migración del panel del dueño (owner_panel):
--   nombre en cada línea de pedido (create_order), stock y confirm_order, acceso del dueño
--   (owner_memberships, link_tenant_owner, tenant_owner_email) y tenants.catalog_source.
-- Cómo ejecutar: SQL Editor del proyecto de desarrollo, node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test owner_panel
-- Resultado esperado: todas las filas de op_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: crea negocios y usuarios auth efímeros y los deshace al
-- final. No deja nada persistente. Sin claves ni contraseñas reales (correos .invalid).
-- =============================================================================

begin;

create temporary table op_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_ok       uuid := 'f0000000-0000-4000-8000-000000000001'; -- activo, al día
  v_other    uuid := 'f0000000-0000-4000-8000-000000000002'; -- activo, otro negocio
  v_paused   uuid := 'f0000000-0000-4000-8000-000000000003'; -- pausado
  v_user_a   uuid := gen_random_uuid();
  v_user_b   uuid := gen_random_uuid();
  v_user_c   uuid := gen_random_uuid();
  v_now      timestamptz := timezone('utc', now());
  v_email_a  text := 'op-ana-' || replace(v_user_a::text, '-', '') || '@ejemplo.invalid';
  v_email_b  text := 'op-beto-' || replace(v_user_b::text, '-', '') || '@ejemplo.invalid';
  v_res      text;
  v_json     jsonb;
  v_json2    jsonb;
  v_cnt      bigint;
  v_cnt2     bigint;
  v_row      record;
  v_stock    integer;
  v_active   boolean;
  v_conf1    timestamptz;
  v_conf2    timestamptz;
  v_currency text;
  v_ok_perm  boolean;
  v_fn       text;
begin
  insert into public.tenants (id, slug, name, country_code, status, paid_until)
  values
    (v_ok,     'op-ok',     'Op ok',     'EC', 'active', v_now + interval '10 days'),
    (v_other,  'op-other',  'Op other',  'EC', 'active', v_now + interval '10 days'),
    (v_paused, 'op-paused', 'Op paused', 'EC', 'paused', v_now + interval '10 days');

  -- Usuarios auth efímeros (se deshacen con la transacción).
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at
  ) values
    ('00000000-0000-0000-0000-000000000000', v_user_a, 'authenticated', 'authenticated', v_email_a,
      extensions.crypt('not-used', extensions.gen_salt('bf')), v_now,
      '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, v_now, v_now),
    ('00000000-0000-0000-0000-000000000000', v_user_b, 'authenticated', 'authenticated', v_email_b,
      extensions.crypt('not-used', extensions.gen_salt('bf')), v_now,
      '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, v_now, v_now),
    ('00000000-0000-0000-0000-000000000000', v_user_c, 'authenticated', 'authenticated',
      'op-sin-negocio-' || replace(v_user_c::text, '-', '') || '@ejemplo.invalid',
      extensions.crypt('not-used', extensions.gen_salt('bf')), v_now,
      '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, v_now, v_now);

  -- Catálogo de v_ok: PAN-01 sin stock controlado (null); el resto con stock propio por prueba.
  insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, stock)
  values
    (v_ok, 'PAN-01', 'Pan de masa madre', 350, 'USD', null),
    (v_ok, 'STK-3',  'Pieza STK-3', 100, 'USD', 5),
    (v_ok, 'STK-4',  'Pieza STK-4', 100, 'USD', 5),
    (v_ok, 'STK-5',  'Pieza STK-5', 100, 'USD', 1),
    (v_ok, 'STK-6',  'Pieza STK-6', 100, 'USD', 1),
    (v_ok, 'STK-7',  'Pieza STK-7', 100, 'USD', 1),
    (v_ok, 'STK-8',  'Pieza STK-8', 100, 'USD', 1);

  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- OP1: create_order guarda el nombre de la línea (recortado) y deja null si no viene.
  begin
    v_res := public.create_order(v_ok, 'PED-OP000001', '593991111111', 'Ana Pérez', 'pickup', null,
      1550, 'web',
      '[{"sku":"PAN-01","qty":1,"name":"  Pan de masa madre ","unit_price_minor":350},
        {"sku":"TOR-02","qty":1,"unit_price_minor":1200}]');
    select oi.name into v_currency from public.order_items oi
      join public.orders o on o.id = oi.order_id
      where o.order_code = 'PED-OP000001' and oi.sku = 'PAN-01';
    select count(*) into v_cnt from public.order_items oi
      join public.orders o on o.id = oi.order_id
      where o.order_code = 'PED-OP000001' and oi.sku = 'TOR-02' and oi.name is null;
    insert into op_results values ('OP1',
      v_res = 'inserted' and v_currency = 'Pan de masa madre' and v_cnt = 1,
      format('res=%s nombre PAN-01=%s TOR-02 sin nombre=%s', v_res, v_currency, v_cnt));
  exception when others then
    insert into op_results values ('OP1', false, 'error: ' || sqlerrm);
  end;

  -- OP2: confirmar un pedido recibido sin stock controlado (PAN-01 con stock null y un SKU sin fila).
  begin
    perform public.create_order(v_ok, 'PED-OP000002', '593991111111', 'Ana', 'pickup', null, 1450, 'web',
      '[{"sku":"PAN-01","qty":3,"name":"Pan de masa madre","unit_price_minor":350},
        {"sku":"SIN-FILA","qty":1,"unit_price_minor":400}]');
    v_json := public.confirm_order(v_ok, 'PED-OP000002');
    select * into v_row from public.orders where tenant_id = v_ok and order_code = 'PED-OP000002';
    select stock into v_stock from public.catalog_items where tenant_id = v_ok and sku = 'PAN-01';
    insert into op_results values ('OP2',
      v_json ->> 'status' = 'confirmed' and v_json -> 'short' = '[]'::jsonb
        and v_row.status = 'confirmado' and v_row.confirmed_at is not null and v_stock is null,
      format('json=%s estado=%s confirmed_at=%s stock PAN-01=%s', v_json, v_row.status, v_row.confirmed_at, v_stock));
  exception when others then
    insert into op_results values ('OP2', false, 'error: ' || sqlerrm);
  end;

  -- OP3: confirmar otra vez → already_confirmed, sin tocar el stock ni confirmed_at.
  begin
    perform public.create_order(v_ok, 'PED-OP000003', '593991111111', 'Ana', 'pickup', null, 200, 'web',
      '[{"sku":"STK-3","qty":2,"unit_price_minor":100}]');
    v_json := public.confirm_order(v_ok, 'PED-OP000003');
    select stock into v_stock from public.catalog_items where tenant_id = v_ok and sku = 'STK-3';
    select confirmed_at into v_conf1 from public.orders where tenant_id = v_ok and order_code = 'PED-OP000003';
    v_json2 := public.confirm_order(v_ok, 'PED-OP000003');
    select confirmed_at into v_conf2 from public.orders where tenant_id = v_ok and order_code = 'PED-OP000003';
    select stock into v_cnt from public.catalog_items where tenant_id = v_ok and sku = 'STK-3';
    insert into op_results values ('OP3',
      v_json ->> 'status' = 'confirmed' and v_stock = 3
        and v_json2 ->> 'status' = 'already_confirmed' and v_json2 -> 'short' = '[]'::jsonb
        and v_cnt = 3 and v_conf1 is not distinct from v_conf2,
      format('1ª=%s stock=%s; 2ª=%s stock=%s', v_json ->> 'status', v_stock, v_json2 ->> 'status', v_cnt));
  exception when others then
    insert into op_results values ('OP3', false, 'error: ' || sqlerrm);
  end;

  -- OP4: stock 5, qty 2 → confirmed y stock 3.
  begin
    perform public.create_order(v_ok, 'PED-OP000004', '593991111111', 'Ana', 'pickup', null, 200, 'web',
      '[{"sku":"STK-4","qty":2,"unit_price_minor":100}]');
    v_json := public.confirm_order(v_ok, 'PED-OP000004');
    select stock, active into v_stock, v_active from public.catalog_items where tenant_id = v_ok and sku = 'STK-4';
    insert into op_results values ('OP4',
      v_json ->> 'status' = 'confirmed' and v_stock = 3 and v_active,
      format('estado=%s stock=%s (esp 3) activo=%s', v_json ->> 'status', v_stock, v_active));
  exception when others then
    insert into op_results values ('OP4', false, 'error: ' || sqlerrm);
  end;

  -- OP5: stock 1, qty 2, sin forzar → short; el pedido sigue recibido y el stock en 1.
  begin
    perform public.create_order(v_ok, 'PED-OP000005', '593991111111', 'Ana', 'pickup', null, 200, 'web',
      '[{"sku":"STK-5","qty":2,"unit_price_minor":100}]');
    v_json := public.confirm_order(v_ok, 'PED-OP000005');
    select status into v_row from public.orders where tenant_id = v_ok and order_code = 'PED-OP000005';
    select stock into v_stock from public.catalog_items where tenant_id = v_ok and sku = 'STK-5';
    select confirmed_at into v_conf1 from public.orders where tenant_id = v_ok and order_code = 'PED-OP000005';
    insert into op_results values ('OP5',
      v_json ->> 'status' = 'short'
        and v_json -> 'short' = jsonb_build_array(jsonb_build_object(
          'sku', 'STK-5', 'name', 'Pieza STK-5', 'qty', 2, 'stock', 1))
        and v_row.status = 'recibido' and v_conf1 is null and v_stock = 1,
      format('json=%s estado=%s stock=%s', v_json, v_row.status, v_stock));
  exception when others then
    insert into op_results values ('OP5', false, 'error: ' || sqlerrm);
  end;

  -- OP6: lo mismo con p_force = true → confirmed, stock 0 (no negativo) y active = false.
  begin
    perform public.create_order(v_ok, 'PED-OP000006', '593991111111', 'Ana', 'pickup', null, 200, 'web',
      '[{"sku":"STK-6","qty":2,"unit_price_minor":100}]');
    v_json := public.confirm_order(v_ok, 'PED-OP000006', true);
    select status into v_row from public.orders where tenant_id = v_ok and order_code = 'PED-OP000006';
    select stock, active into v_stock, v_active from public.catalog_items where tenant_id = v_ok and sku = 'STK-6';
    insert into op_results values ('OP6',
      v_json ->> 'status' = 'confirmed'
        and v_json -> 'short' = jsonb_build_array(jsonb_build_object(
          'sku', 'STK-6', 'name', 'Pieza STK-6', 'qty', 2, 'stock', 1))
        and v_row.status = 'confirmado' and v_stock = 0 and v_active is false,
      format('json=%s estado=%s stock=%s activo=%s', v_json, v_row.status, v_stock, v_active));
  exception when others then
    insert into op_results values ('OP6', false, 'error: ' || sqlerrm);
  end;

  -- OP7: dos líneas del mismo SKU (1 + 1) con stock 1 → short con qty 2 (se suma por SKU).
  begin
    perform public.create_order(v_ok, 'PED-OP000007', '593991111111', 'Ana', 'pickup', null, 200, 'web',
      '[{"sku":"STK-7","qty":1,"unit_price_minor":100},{"sku":"STK-7","qty":1,"unit_price_minor":100}]');
    v_json := public.confirm_order(v_ok, 'PED-OP000007');
    select stock into v_stock from public.catalog_items where tenant_id = v_ok and sku = 'STK-7';
    insert into op_results values ('OP7',
      v_json ->> 'status' = 'short'
        and v_json -> 'short' = jsonb_build_array(jsonb_build_object(
          'sku', 'STK-7', 'name', 'Pieza STK-7', 'qty', 2, 'stock', 1))
        and v_stock = 1,
      format('json=%s stock=%s', v_json, v_stock));
  exception when others then
    insert into op_results values ('OP7', false, 'error: ' || sqlerrm);
  end;

  -- OP8: la última pieza: A y B de 1 unidad con stock 1 → A confirmed (stock 0), B short.
  begin
    perform public.create_order(v_ok, 'PED-OP00008A', '593991111111', 'Ana', 'pickup', null, 100, 'web',
      '[{"sku":"STK-8","qty":1,"unit_price_minor":100}]');
    perform public.create_order(v_ok, 'PED-OP00008B', '593992222222', 'Beto', 'pickup', null, 100, 'web',
      '[{"sku":"STK-8","qty":1,"unit_price_minor":100}]');
    v_json := public.confirm_order(v_ok, 'PED-OP00008A');
    v_json2 := public.confirm_order(v_ok, 'PED-OP00008B');
    select stock, active into v_stock, v_active from public.catalog_items where tenant_id = v_ok and sku = 'STK-8';
    select status into v_row from public.orders where tenant_id = v_ok and order_code = 'PED-OP00008B';
    insert into op_results values ('OP8',
      v_json ->> 'status' = 'confirmed' and v_json2 ->> 'status' = 'short'
        and v_json2 -> 'short' = jsonb_build_array(jsonb_build_object(
          'sku', 'STK-8', 'name', 'Pieza STK-8', 'qty', 1, 'stock', 0))
        and v_stock = 0 and v_active is false and v_row.status = 'recibido',
      format('A=%s B=%s stock=%s B estado=%s', v_json ->> 'status', v_json2 ->> 'status', v_stock, v_row.status));
  exception when others then
    insert into op_results values ('OP8', false, 'error: ' || sqlerrm);
  end;

  -- OP9: código de pedido de otro negocio (o inexistente) → not_found y ese pedido no se toca.
  begin
    perform public.create_order(v_other, 'PED-OP000009', '593993333333', 'Cris', 'pickup', null, 350, 'web',
      '[{"sku":"PAN-01","qty":1,"unit_price_minor":350}]');
    v_json := public.confirm_order(v_ok, 'PED-OP000009');
    v_json2 := public.confirm_order(v_ok, 'PED-NOEXISTE');
    select status into v_row from public.orders where tenant_id = v_other and order_code = 'PED-OP000009';
    insert into op_results values ('OP9',
      v_json ->> 'status' = 'not_found' and v_json -> 'short' = '[]'::jsonb
        and v_json2 ->> 'status' = 'not_found' and v_row.status = 'recibido',
      format('ajeno=%s inexistente=%s estado del ajeno=%s', v_json ->> 'status', v_json2 ->> 'status', v_row.status));
  exception when others then
    insert into op_results values ('OP9', false, 'error: ' || sqlerrm);
  end;

  -- OP10: negocio pausado → 'tenant not enabled' y el pedido queda como estaba.
  -- (el pedido se inserta fuera del bloque que falla: el error deshace lo que ese bloque hizo)
  insert into public.orders (tenant_id, order_code, customer_wa_id, subtotal_minor, source,
    buyer_name, fulfillment_method)
  values (v_paused, 'PED-OP000010', '593994444444', 100, 'web', 'Pau', 'pickup');
  begin
    perform public.confirm_order(v_paused, 'PED-OP000010');
    insert into op_results values ('OP10', false, 'confirmó un pedido de un negocio pausado');
  exception when others then
    select status into v_row from public.orders where tenant_id = v_paused and order_code = 'PED-OP000010';
    insert into op_results values ('OP10',
      sqlerrm = 'confirm_order: tenant not enabled' and v_row.status = 'recibido',
      format('error=%s estado=%s', sqlerrm, v_row.status));
  end;

  -- OP11: solo service_role: ni authenticated, ni anon, ni sin rol, en las cuatro funciones.
  declare
    v_role text;
    v_good integer := 0;
    v_msgs text := '';
  begin
    foreach v_role in array array['authenticated', 'anon', ''] loop
      perform set_config('request.jwt.claim.role', v_role, true);
      begin
        perform public.confirm_order(v_ok, 'PED-OP000009');
        v_msgs := v_msgs || ' confirm_order(' || v_role || ') ejecutó;';
      exception when others then
        if sqlerrm = 'confirm_order: only service_role may execute' then v_good := v_good + 1;
        else v_msgs := v_msgs || ' confirm_order=' || sqlerrm || ';'; end if;
      end;
      begin
        perform public.owner_memberships(v_user_a);
        v_msgs := v_msgs || ' owner_memberships(' || v_role || ') ejecutó;';
      exception when others then
        if sqlerrm = 'owner_memberships: only service_role may execute' then v_good := v_good + 1;
        else v_msgs := v_msgs || ' owner_memberships=' || sqlerrm || ';'; end if;
      end;
      begin
        perform public.link_tenant_owner(v_ok, v_email_b);
        v_msgs := v_msgs || ' link_tenant_owner(' || v_role || ') ejecutó;';
      exception when others then
        if sqlerrm = 'link_tenant_owner: only service_role may execute' then v_good := v_good + 1;
        else v_msgs := v_msgs || ' link_tenant_owner=' || sqlerrm || ';'; end if;
      end;
      begin
        perform public.tenant_owner_email(v_ok);
        v_msgs := v_msgs || ' tenant_owner_email(' || v_role || ') ejecutó;';
      exception when others then
        if sqlerrm = 'tenant_owner_email: only service_role may execute' then v_good := v_good + 1;
        else v_msgs := v_msgs || ' tenant_owner_email=' || sqlerrm || ';'; end if;
      end;
    end loop;
    v_ok_perm := true;
    foreach v_fn in array array[
      'public.confirm_order(uuid,text,boolean)', 'public.owner_memberships(uuid)',
      'public.link_tenant_owner(uuid,text)', 'public.tenant_owner_email(uuid)'] loop
      v_ok_perm := v_ok_perm
        and not has_function_privilege('anon', v_fn, 'execute')
        and not has_function_privilege('authenticated', v_fn, 'execute')
        and has_function_privilege('service_role', v_fn, 'execute');
    end loop;
    select count(*) into v_cnt from public.tenant_members where tenant_id = v_ok;
    insert into op_results values ('OP11', v_good = 12 and v_ok_perm and v_cnt = 0,
      format('rechazos correctos=%s de 12; permisos de execute bien=%s; miembros creados=%s;%s',
        v_good, v_ok_perm, v_cnt, v_msgs));
    perform set_config('request.jwt.claim.role', 'service_role', true);
  end;

  -- OP12: owner_memberships: una fila con la moneda y la zona horaria del país; sin negocio, 0 filas.
  begin
    insert into public.tenant_members (tenant_id, user_id, role) values (v_ok, v_user_a, 'owner');
    select currency into v_currency from public.countries where code = 'EC';
    select count(*) into v_cnt from public.owner_memberships(v_user_a);
    select count(*) into v_cnt2 from public.owner_memberships(v_user_c);
    select m into v_json from public.owner_memberships(v_user_a) as m limit 1;
    insert into op_results values ('OP12',
      v_cnt = 1 and v_cnt2 = 0 and v_currency is not null
        and v_json ->> 'tenant_id' = v_ok::text and v_json ->> 'name' = 'Op ok'
        and v_json ->> 'slug' = 'op-ok' and v_json ->> 'currency' = v_currency
        and v_json ->> 'timezone' = 'America/Guayaquil'
        and v_json -> 'entitlements' = public.tenant_entitlements(v_ok)
        and (v_json -> 'entitlements' ->> 'messaging_enabled')::boolean is true,
      format('filas con negocio=%s sin negocio=%s json=%s', v_cnt, v_cnt2, v_json));
  exception when others then
    insert into op_results values ('OP12', false, 'error: ' || sqlerrm);
  end;

  -- OP13: link_tenant_owner (correo con espacios y mayúsculas) y tenant_owner_email.
  begin
    select public.tenant_owner_email(v_other) into v_currency; -- sin dueño todavía
    v_res := public.link_tenant_owner(v_other, '  ' || upper(v_email_b) || ' ');
    v_json := to_jsonb(v_res);
    v_json2 := to_jsonb(public.link_tenant_owner(v_other, v_email_b));
    select count(*) into v_cnt from public.tenant_members
      where tenant_id = v_other and user_id = v_user_b and role = 'owner';
    declare
      v_in_use text; v_no_user text; v_no_tenant text;
    begin
      begin
        perform public.link_tenant_owner(v_ok, v_email_b);
        v_in_use := 'aceptó un correo de otro negocio';
      exception when others then v_in_use := sqlerrm; end;
      begin
        perform public.link_tenant_owner(v_ok, 'nadie-' || replace(gen_random_uuid()::text, '-', '') || '@ejemplo.invalid');
        v_no_user := 'aceptó un correo inexistente';
      exception when others then v_no_user := sqlerrm; end;
      begin
        perform public.link_tenant_owner('f0000000-0000-4000-8000-0000000000ff', v_email_b);
        v_no_tenant := 'aceptó un negocio inexistente';
      exception when others then v_no_tenant := sqlerrm; end;
      insert into op_results values ('OP13',
        v_currency is null
          and v_json = '"linked"'::jsonb and v_json2 = '"already_linked"'::jsonb and v_cnt = 1
          and v_in_use = 'link_tenant_owner: email in use'
          and v_no_user = 'link_tenant_owner: user not found'
          and v_no_tenant = 'link_tenant_owner: tenant not found'
          and public.tenant_owner_email(v_other) = lower(v_email_b)
          and public.tenant_owner_email(v_ok) = lower(v_email_a)
          and public.tenant_owner_email(v_paused) is null,
        format('1ª=%s 2ª=%s miembros=%s; otro negocio=%s; sin usuario=%s; sin negocio=%s',
          v_json, v_json2, v_cnt, v_in_use, v_no_user, v_no_tenant));
    end;
  exception when others then
    insert into op_results values ('OP13', false, 'error: ' || sqlerrm);
  end;

  -- OP14: stock 0 desactiva el producto; stock null no toca active.
  begin
    insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, stock)
    values (v_ok, 'TRG-1', 'Trigger 1', 100, 'USD', 4);
    update public.catalog_items set stock = 0 where tenant_id = v_ok and sku = 'TRG-1';
    select active into v_active from public.catalog_items where tenant_id = v_ok and sku = 'TRG-1';
    update public.catalog_items set stock = null where tenant_id = v_ok and sku = 'TRG-1';
    select active, stock into v_row from public.catalog_items where tenant_id = v_ok and sku = 'TRG-1';
    -- también al insertar con stock 0
    insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, stock)
    values (v_ok, 'TRG-2', 'Trigger 2', 100, 'USD', 0);
    select count(*) into v_cnt from public.catalog_items
      where tenant_id = v_ok and sku = 'TRG-2' and active is false;
    -- stock null en un producto activo lo deja activo
    insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, stock)
    values (v_ok, 'TRG-3', 'Trigger 3', 100, 'USD', 2);
    update public.catalog_items set stock = null where tenant_id = v_ok and sku = 'TRG-3';
    select count(*) into v_cnt2 from public.catalog_items
      where tenant_id = v_ok and sku = 'TRG-3' and active is true;
    insert into op_results values ('OP14',
      v_active is false and v_row.active is false and v_row.stock is null and v_cnt = 1 and v_cnt2 = 1,
      format('tras stock=0 activo=%s; tras stock=null activo=%s (esp false: no se reactiva); insert con 0 inactivos=%s; null deja activo=%s',
        v_active, v_row.active, v_cnt, v_cnt2));
  exception when others then
    insert into op_results values ('OP14', false, 'error: ' || sqlerrm);
  end;

  -- OP15: tenants.catalog_source vale 'panel' por defecto (M3, B4) y rechaza otros valores.
  begin
    select catalog_source into v_currency from public.tenants where id = v_ok;
    update public.tenants set catalog_source = 'panel' where id = v_other;
    select count(*) into v_cnt from public.tenants where id = v_other and catalog_source = 'panel';
    begin
      update public.tenants set catalog_source = 'otro' where id = v_ok;
      insert into op_results values ('OP15', false, 'aceptó catalog_source = otro');
    exception when check_violation then
      insert into op_results values ('OP15', v_currency = 'panel' and v_cnt = 1,
        format('por defecto=%s; panel aceptado=%s; otro rechazado', v_currency, v_cnt));
    end;
  exception when others then
    insert into op_results values ('OP15', false, 'error: ' || sqlerrm);
  end;

  -- OP16: stock negativo rechazado por el check.
  begin
    insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, stock)
    values (v_ok, 'NEG-1', 'Negativo', 100, 'USD', -1);
    insert into op_results values ('OP16', false, 'aceptó stock negativo');
  exception when check_violation then
    insert into op_results values ('OP16', true, 'stock negativo rechazado');
  when others then
    insert into op_results values ('OP16', false, 'error: ' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from op_results order by test_id;

rollback;
