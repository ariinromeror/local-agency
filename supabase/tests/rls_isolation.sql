-- =============================================================================
-- Propósito: tests de aislamiento RLS entre tenants (paso 2.8) y de permisos de lectura/escritura.
-- Cómo ejecutar: SQL Editor del proyecto de desarrollo (pegar el archivo completo y Run),
--   node --env-file=.env.local ops/apply-migrations.mjs --test rls, o en CI con
--   node ops/run-sql-tests.mjs (base simulada, ver supabase/tests/ci/).
-- Resultado esperado: TODAS las filas de t_results con passed = true (T1 a T8 y T10 a T13; no hay T9).
--   T8 comprueba que la vista public_catalog ya no existe (retirada en T41); T10, que authenticated
--   no lea las tablas internas (BUG-005, corregido en 20261014193311); T11-T13, los privilegios por
--   defecto.
-- Solo prueba: todo corre dentro de BEGIN/ROLLBACK; no persiste nada.
-- No contiene contraseñas ni claves.
-- =============================================================================

begin;

-- Resultados (solo escribe postgres tras reset role)
create temporary table t_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_user_a uuid;
  v_user_b uuid;
  v_tenant_a uuid;
  v_tenant_b uuid;
  v_currency_b text;
  v_item_id uuid;
  v_customer_id uuid;
  v_order_id uuid;
  v_item_name text := 'RLS isolation item B';
  v_customer_name text := 'Cliente demo B';
  v_cnt bigint;
  v_t1 boolean;
  v_t1_detail text;
  v_t2 boolean;
  v_t2_detail text;
  v_t3 boolean;
  v_t3_detail text;
  v_t4 boolean;
  v_t4_detail text;
  v_t5 boolean;
  v_t5_detail text;
  v_t6 boolean;
  v_t6_detail text;
  v_t7 boolean;
  v_t7_detail text;
  v_t8 boolean;
  v_t8_detail text;
  v_t10 boolean;
  v_t10_detail text;
  v_name_check text;
begin
  -- ---------------------------------------------------------------------------
  -- Paso 1: resolver usuarios y tenants de prueba
  -- ---------------------------------------------------------------------------
  select id into v_user_a
  from auth.users
  where email = 'prueba-a@ejemplo.com';

  if v_user_a is null then
    raise exception 'Falta auth.users para prueba-a@ejemplo.com';
  end if;

  select id into v_user_b
  from auth.users
  where email = 'prueba-b@ejemplo.com';

  if v_user_b is null then
    raise exception 'Falta auth.users para prueba-b@ejemplo.com';
  end if;

  select tm.tenant_id into v_tenant_a
  from public.tenant_members as tm
  where tm.user_id = v_user_a
  limit 1;

  if v_tenant_a is null then
    raise exception 'Falta tenant_members para prueba-a@ejemplo.com';
  end if;

  select tm.tenant_id into v_tenant_b
  from public.tenant_members as tm
  where tm.user_id = v_user_b
  limit 1;

  if v_tenant_b is null then
    raise exception 'Falta tenant_members para prueba-b@ejemplo.com';
  end if;

  if v_tenant_a = v_tenant_b then
    raise exception 'A y B pertenecen al mismo tenant; el aislamiento no se puede probar';
  end if;

  -- Currency lives on countries (tenants.currency removed in billing migration).
  select c.currency into v_currency_b
  from public.tenants as t
  inner join public.countries as c on c.code = t.country_code
  where t.id = v_tenant_b;

  -- ---------------------------------------------------------------------------
  -- Paso 2: datos de B (como postgres; salta RLS)
  -- ---------------------------------------------------------------------------
  insert into public.catalog_items (
    tenant_id, sku, name, price_minor, currency, options, active
  ) values (
    v_tenant_b,
    'RLS-TEST-SKU-B',
    v_item_name,
    100,
    v_currency_b,
    '{}'::jsonb,
    true
  )
  returning id into v_item_id;

  insert into public.customers (
    tenant_id, wa_id, name
  ) values (
    v_tenant_b,
    'wa-demo-b-rls-001',
    v_customer_name
  )
  returning id into v_customer_id;

  insert into public.orders (
    tenant_id, order_code, customer_wa_id, status, subtotal_minor, source,
    buyer_name, fulfillment_method, delivery_address
  ) values (
    v_tenant_b,
    'PED-RLSTESTB',
    'wa-demo-b-rls-001',
    'recibido',
    100,
    'rls_isolation_test',
    'Cliente RLS B',
    'pickup',
    null
  )
  returning id into v_order_id;

  -- ---------------------------------------------------------------------------
  -- Paso 4: impersonar usuario A (resultados solo en variables)
  -- ---------------------------------------------------------------------------
  perform set_config(
    'request.jwt.claims',
    json_build_object(
      'sub', v_user_a::text,
      'role', 'authenticated'
    )::text,
    true
  );
  execute 'set local role authenticated';

  -- T1: A no lee catalog_items de B
  -- Si falla: fuga SELECT de catálogo entre tenants.
  select count(*) into v_cnt
  from public.catalog_items
  where tenant_id = v_tenant_b;
  v_t1 := (v_cnt = 0);
  v_t1_detail := format('A catalog_items de B count=%s (esperado 0)', v_cnt);

  -- T2: A no lee orders de B
  -- Si falla: fuga SELECT de pedidos entre tenants.
  select count(*) into v_cnt
  from public.orders
  where tenant_id = v_tenant_b;
  v_t2 := (v_cnt = 0);
  v_t2_detail := format('A orders de B count=%s (esperado 0)', v_cnt);

  -- T3: A no lee customers de B
  -- Si falla: fuga SELECT de clientes (PII) entre tenants.
  select count(*) into v_cnt
  from public.customers
  where tenant_id = v_tenant_b;
  v_t3 := (v_cnt = 0);
  v_t3_detail := format('A customers de B count=%s (esperado 0)', v_cnt);

  -- T4: A intenta insertar catalog_item en B
  -- Si falla: A pudo crear filas en el catálogo de B.
  v_t4 := false;
  v_t4_detail := 'insert blocked or no row';
  begin
    insert into public.catalog_items (
      tenant_id, sku, name, price_minor, currency, options, active
    ) values (
      v_tenant_b,
      'RLS-TEST-SKU-A-ATTACK',
      'should not persist',
      1,
      v_currency_b,
      '{}'::jsonb,
      true
    );
    get diagnostics v_cnt = row_count;
    v_t4 := (v_cnt = 0);
    v_t4_detail := format('insert row_count=%s (esperado 0 o error)', v_cnt);
  exception
    when insufficient_privilege then
      v_t4 := true;
      v_t4_detail := format('insert raised: %s', sqlerrm);
  end;

  -- T5: A intenta actualizar catalog_item de B
  -- Si falla: A pudo cambiar el nombre del ítem de B.
  v_t5 := false;
  v_t5_detail := 'update blocked or 0 rows';
  begin
    update public.catalog_items
    set name = 'hacked-by-A'
    where id = v_item_id;
    get diagnostics v_cnt = row_count;
    v_t5 := (v_cnt = 0);
    v_t5_detail := format('update row_count=%s (esperado 0 o error)', v_cnt);
  exception
    when insufficient_privilege then
      v_t5 := true;
      v_t5_detail := format('update raised: %s', sqlerrm);
  end;

  -- T6: A intenta insertar order en B
  -- Si falla: A pudo crear pedidos en B.
  v_t6 := false;
  v_t6_detail := 'insert blocked or no row';
  begin
    insert into public.orders (
      tenant_id, order_code, customer_wa_id, status, subtotal_minor, source,
      buyer_name, fulfillment_method, delivery_address
    ) values (
      v_tenant_b,
      'PED-ATTACK-A',
      'wa-demo-b-rls-001',
      'recibido',
      1,
      'rls_isolation_attack',
      'Ataque',
      'pickup',
      null
    );
    get diagnostics v_cnt = row_count;
    v_t6 := (v_cnt = 0);
    v_t6_detail := format('insert row_count=%s (esperado 0 o error)', v_cnt);
  exception
    when insufficient_privilege then
      v_t6 := true;
      v_t6_detail := format('insert raised: %s', sqlerrm);
  end;

  -- T7: A intenta actualizar customer de B
  -- Si falla: A pudo mutar clientes de B.
  v_t7 := false;
  v_t7_detail := 'update blocked or 0 rows';
  begin
    update public.customers
    set name = 'hacked-by-A'
    where id = v_customer_id;
    get diagnostics v_cnt = row_count;
    v_t7 := (v_cnt = 0);
    v_t7_detail := format('update row_count=%s (esperado 0 o error)', v_cnt);
  exception
    when insufficient_privilege then
      v_t7 := true;
      v_t7_detail := format('update raised: %s', sqlerrm);
  end;

  -- T10: authenticated no debe tener privilegio SELECT en tablas internas (BUG-005)
  -- BUG-005 corregido por 20261014193311; passed = true.
  v_t10 := not (
    has_table_privilege('authenticated', 'public.audit_log', 'select')
    or has_table_privilege('authenticated', 'public.error_log', 'select')
    or has_table_privilege('authenticated', 'public.inbound_events', 'select')
  );
  v_t10_detail := format(
    'SELECT grants: audit_log=%s error_log=%s inbound_events=%s',
    has_table_privilege('authenticated', 'public.audit_log', 'select'),
    has_table_privilege('authenticated', 'public.error_log', 'select'),
    has_table_privilege('authenticated', 'public.inbound_events', 'select')
  );

  -- ---------------------------------------------------------------------------
  -- Paso 5: volver a postgres; T8; post-checks; volcar t_results
  -- ---------------------------------------------------------------------------
  execute 'reset role';

  -- T8: la vista public_catalog fue retirada (T41, ADR 021): nadie la usaba y su acceso anónimo
  -- era una promesa vacía. Si reaparece, hay que decidir su diseño y probarlo.
  v_t8 := to_regclass('public.public_catalog') is null;
  v_t8_detail := format(
    'public_catalog existe=%s (esperado false)',
    to_regclass('public.public_catalog') is not null
  );

  -- Verificar que B no cambió tras ataques de A
  select count(*) into v_cnt
  from public.catalog_items
  where tenant_id = v_tenant_b
    and sku = 'RLS-TEST-SKU-A-ATTACK';
  if v_cnt <> 0 then
    v_t4 := false;
    v_t4_detail := v_t4_detail || ' | POST: apareció SKU de ataque en B';
  end if;

  select name into v_name_check
  from public.catalog_items
  where id = v_item_id;
  if v_name_check is distinct from v_item_name then
    v_t5 := false;
    v_t5_detail := v_t5_detail
      || format(' | POST: name ahora=%s', v_name_check);
  end if;

  select count(*) into v_cnt
  from public.orders
  where tenant_id = v_tenant_b
    and order_code = 'PED-ATTACK-A';
  if v_cnt <> 0 then
    v_t6 := false;
    v_t6_detail := v_t6_detail || ' | POST: apareció PED-ATTACK-A en B';
  end if;

  select name into v_name_check
  from public.customers
  where id = v_customer_id;
  if v_name_check is distinct from v_customer_name then
    v_t7 := false;
    v_t7_detail := v_t7_detail
      || format(' | POST: customer name ahora=%s', v_name_check);
  end if;

  -- Filas semilla de B del paso 2 siguen presentes
  if not exists (select 1 from public.catalog_items where id = v_item_id) then
    raise exception 'POST: desapareció catalog_item de B del paso 2';
  end if;
  if not exists (select 1 from public.customers where id = v_customer_id) then
    raise exception 'POST: desapareció customer de B del paso 2';
  end if;
  if not exists (select 1 from public.orders where id = v_order_id) then
    raise exception 'POST: desapareció order de B del paso 2';
  end if;

  insert into t_results values ('T1', v_t1, v_t1_detail);
  insert into t_results values ('T2', v_t2, v_t2_detail);
  insert into t_results values ('T3', v_t3, v_t3_detail);
  insert into t_results values ('T4', v_t4, v_t4_detail);
  insert into t_results values ('T5', v_t5, v_t5_detail);
  insert into t_results values ('T6', v_t6, v_t6_detail);
  insert into t_results values ('T7', v_t7, v_t7_detail);
  insert into t_results values ('T8', v_t8, v_t8_detail);
  insert into t_results values ('T10', v_t10, v_t10_detail);
end;
$$;

-- T11 / T12 (DB-03): privilegios por defecto. Corren como postgres; los objetos de
-- prueba se crean dentro de esta transacción y desaparecen con el rollback.
do $$
declare
  v_exposed text[];
  v_t12 boolean;
begin
  -- T11: ninguna tabla/vista de public es accesible para anon, salvo la lista permitida.
  select array_agg(c.relname::text order by c.relname)
  into v_exposed
  from pg_class as c
  join pg_namespace as n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relkind in ('r', 'v', 'm', 'p', 'f')
    and has_table_privilege(
      'anon', c.oid,
      'select,insert,update,delete,truncate,references,trigger'
    );
  insert into t_results values (
    'T11',
    v_exposed is null,
    format('anon con privilegios en: %s', coalesce(v_exposed::text, 'ninguna'))
  );

  -- T12: lo que se cree a partir de ahora nace sin privilegios para anon/authenticated.
  create table public.zz_default_priv_probe (id integer);
  create function public.zz_default_priv_probe_fn() returns integer
    language sql as 'select 1';
  create sequence public.zz_default_priv_probe_seq;

  v_t12 := not (
    has_table_privilege('anon', 'public.zz_default_priv_probe',
      'select,insert,update,delete,truncate,references,trigger')
    or has_table_privilege('authenticated', 'public.zz_default_priv_probe',
      'select,insert,update,delete,truncate,references,trigger')
    or has_function_privilege('anon', 'public.zz_default_priv_probe_fn()', 'execute')
    or has_function_privilege('authenticated', 'public.zz_default_priv_probe_fn()', 'execute')
    or has_sequence_privilege('anon', 'public.zz_default_priv_probe_seq', 'usage,select,update')
    or has_sequence_privilege('authenticated', 'public.zz_default_priv_probe_seq', 'usage,select,update')
  );
  -- T13: la clave de servicio (agency-api, n8n) conserva el acceso a lo nuevo.
  insert into t_results values (
    'T13',
    has_table_privilege('service_role', 'public.zz_default_priv_probe',
      'select,insert,update,delete')
    and has_function_privilege('service_role', 'public.zz_default_priv_probe_fn()', 'execute')
    and has_sequence_privilege('service_role', 'public.zz_default_priv_probe_seq', 'usage'),
    'service_role con acceso a tabla, función y secuencia nuevas'
  );
  insert into t_results values (
    'T12',
    v_t12,
    format(
      'tabla anon=%s auth=%s | función anon=%s auth=%s | secuencia anon=%s auth=%s',
      has_table_privilege('anon', 'public.zz_default_priv_probe', 'select'),
      has_table_privilege('authenticated', 'public.zz_default_priv_probe', 'select'),
      has_function_privilege('anon', 'public.zz_default_priv_probe_fn()', 'execute'),
      has_function_privilege('authenticated', 'public.zz_default_priv_probe_fn()', 'execute'),
      has_sequence_privilege('anon', 'public.zz_default_priv_probe_seq', 'usage'),
      has_sequence_privilege('authenticated', 'public.zz_default_priv_probe_seq', 'usage')
    )
  );
end;
$$;

-- Mostrar resultados (aún dentro de la transacción)
select * from t_results order by test_id;

-- Paso 6: nada persiste
rollback;
