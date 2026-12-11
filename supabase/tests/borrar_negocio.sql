-- =============================================================================
-- Propósito: pruebas de la migración 20261129130000 (paso 30): borrar un negocio entero.
--   tenant_delete_summary cuenta lo que se perdería; tenant_delete_check comprueba sin borrar
--   (existe, está pausado, no es de las pruebas internas, nombre exacto); delete_tenant repite
--   esa comprobación, deja una línea «tenant_deleted» en audit_log y borra el negocio con todo
--   lo suyo, sin tocar a los demás. Solo service_role.
-- Cómo ejecutar: node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test borrar_negocio
-- Resultado esperado: todas las filas de bn_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK.
-- =============================================================================

begin;

create temporary table bn_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_t     uuid := 'f6000000-0000-4000-8000-000000000001'; -- el que se borra (pausado)
  v_t2    uuid := 'f6000000-0000-4000-8000-000000000002'; -- otro negocio (debe quedar igual)
  v_act   uuid := 'f6000000-0000-4000-8000-000000000003'; -- activo
  v_demo  uuid := 'f6000000-0000-4000-8000-000000000004'; -- demo-* (protegido)
  v_pa    uuid;                                           -- prueba-a (protegido)
  v_pb    uuid;                                           -- prueba-b (protegido)
  v_user  uuid := 'f6000000-0000-4000-8000-0000000000aa';
  v_plan  uuid := 'b0000000-0000-4000-8000-000000000030';
  v_now   timestamptz := timezone('utc', now());
  v_order uuid;
  v_order2 uuid;
  v_sum   jsonb;
  v_out   jsonb;
  v_n     integer;
  v_n2    integer;
  v_ok    boolean;
  v_msg   text;
begin
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password,
                          email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
                          created_at, updated_at)
  values ('00000000-0000-0000-0000-000000000000', v_user, 'authenticated', 'authenticated',
          'bn-ephemeral@example.invalid', extensions.crypt('not-used', extensions.gen_salt('bf')),
          v_now, '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, v_now, v_now);

  insert into public.tenants (id, slug, name, country_code, status, paid_until, catalog_source)
  values (v_t, 'bn-borrar', 'Bn Borrar', 'EC', 'paused', v_now + interval '10 days', 'panel'),
         (v_t2, 'bn-otro', 'Bn Otro', 'EC', 'paused', v_now + interval '10 days', 'panel'),
         (v_act, 'bn-activo', 'Bn Activo', 'EC', 'active', v_now + interval '10 days', 'panel'),
         (v_demo, 'demo-bn', 'Demo Bn', 'EC', 'paused', v_now + interval '10 days', 'panel');
  insert into public.tenants (slug, name, country_code, status, paid_until, catalog_source)
  values ('prueba-a', 'Prueba A', 'EC', 'paused', v_now + interval '10 days', 'panel'),
         ('prueba-b', 'Prueba B', 'EC', 'paused', v_now + interval '10 days', 'panel')
  on conflict (slug) do update set status = 'paused';
  select id into v_pa from public.tenants where slug = 'prueba-a';
  select id into v_pb from public.tenants where slug = 'prueba-b';

  perform set_config('request.jwt.claim.role', 'service_role', true);

  insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, category, image_urls, active)
  values (v_t, 'A', 'A', 100, 'USD', 'Otros', array['https://x/a1.jpg','https://x/shared.jpg'], true),
         (v_t, 'B', 'B', 100, 'USD', 'Otros', array['https://x/shared.jpg'], true),
         (v_t, 'C', 'C', 100, 'USD', 'Otros', array['https://x/c1.jpg'], true),
         (v_t2, 'A', 'A otro', 100, 'USD', 'Otros', array['https://x/o1.jpg'], true);

  insert into public.orders (tenant_id, order_code, customer_wa_id, subtotal_minor, source,
                             buyer_name, fulfillment_method)
  values (v_t, 'PED-BN000001', '593990000001', 100, 'web', 'Bn', 'pickup')
  returning id into v_order;
  insert into public.orders (tenant_id, order_code, customer_wa_id, subtotal_minor, source,
                             buyer_name, fulfillment_method)
  values (v_t, 'PED-BN000002', '593990000001', 100, 'web', 'Bn', 'pickup');
  insert into public.order_items (tenant_id, order_id, sku, qty, unit_price_minor)
  values (v_t, v_order, 'A', 1, 100);
  insert into public.orders (tenant_id, order_code, customer_wa_id, subtotal_minor, source,
                             buyer_name, fulfillment_method)
  values (v_t2, 'PED-BN000003', '593990000002', 100, 'web', 'Otro', 'pickup')
  returning id into v_order2;
  insert into public.order_items (tenant_id, order_id, sku, qty, unit_price_minor)
  values (v_t2, v_order2, 'A', 1, 100);

  insert into public.payments (tenant_id, paid_at, plan_id, days_added, paid_until_after, recorded_by)
  values (v_t, v_now, v_plan, 30, v_now + interval '30 days', v_user),
         (v_t2, v_now, v_plan, 30, v_now + interval '30 days', v_user);
  insert into public.messages (tenant_id, direction, wa_message_id, kind, body_redacted)
  values (v_t, 'inbound', 'wa-bn-1', 'text', 'hola'),
         (v_t2, 'inbound', 'wa-bn-2', 'text', 'hola');
  insert into public.audit_log (tenant_id, actor, action)
  values (v_t, 'operator', 'bn-vieja');

  -- BN7: el resumen cuenta bien (3 productos, 3 fotos distintas, 2 pedidos, 1 cobro).
  begin
    v_sum := public.tenant_delete_summary(v_t);
    insert into bn_results values ('BN7',
      v_sum->>'name' = 'Bn Borrar' and v_sum->>'slug' = 'bn-borrar' and v_sum->>'status' = 'paused'
      and (v_sum->>'products')::int = 3 and (v_sum->>'photos')::int = 3
      and (v_sum->>'orders')::int = 2 and (v_sum->>'payments')::int = 1,
      v_sum::text);
  exception when others then
    insert into bn_results values ('BN7', false, 'error: ' || sqlerrm);
  end;

  -- BN2: un negocio activo → tenant_not_paused y NO se borra nada.
  begin
    v_ok := false; v_msg := 'no lanzó';
    begin
      perform public.delete_tenant(v_act, 'Bn Activo');
    exception when others then
      v_ok := sqlerrm like '%tenant_not_paused%'; v_msg := sqlerrm;
    end;
    select count(*) into v_n from public.tenants where id = v_act;
    insert into bn_results values ('BN2', v_ok and v_n = 1, v_msg || ' / filas=' || v_n);
  exception when others then
    insert into bn_results values ('BN2', false, 'error: ' || sqlerrm);
  end;

  -- BN3: demo-*, prueba-a y prueba-b → tenant_protected (aunque estén pausados).
  begin
    v_ok := true; v_msg := '';
    declare
      v_id uuid;
      v_name text;
    begin
      for v_id, v_name in
        select id, name from public.tenants where id in (v_demo, v_pa, v_pb)
      loop
        begin
          perform public.delete_tenant(v_id, v_name);
          v_ok := false; v_msg := v_msg || ' no lanzó(' || v_name || ')';
        exception when others then
          if sqlerrm not like '%tenant_protected%' then
            v_ok := false; v_msg := v_msg || ' otro error(' || sqlerrm || ')';
          end if;
        end;
      end loop;
    end;
    select count(*) into v_n from public.tenants where id in (v_demo, v_pa, v_pb);
    insert into bn_results values ('BN3', v_ok and v_n = 3, 'protegidos que siguen=' || v_n || v_msg);
  exception when others then
    insert into bn_results values ('BN3', false, 'error: ' || sqlerrm);
  end;

  -- BN4: nombre distinto (incluida otra mayúscula) → confirm_mismatch y NO se borra.
  begin
    v_ok := true; v_msg := '';
    begin
      perform public.delete_tenant(v_t, 'bn borrar');
      v_ok := false; v_msg := 'mayúscula distinta no lanzó';
    exception when others then
      if sqlerrm not like '%confirm_mismatch%' then v_ok := false; v_msg := sqlerrm; end if;
    end;
    begin
      perform public.tenant_delete_check(v_t, 'Otro nombre');
      v_ok := false; v_msg := v_msg || ' check no lanzó';
    exception when others then
      if sqlerrm not like '%confirm_mismatch%' then v_ok := false; v_msg := v_msg || sqlerrm; end if;
    end;
    select count(*) into v_n from public.tenants where id = v_t;
    select count(*) into v_n2 from public.catalog_items where tenant_id = v_t;
    insert into bn_results values ('BN4', v_ok and v_n = 1 and v_n2 = 3, v_msg || ' filas=' || v_n || '/' || v_n2);
  exception when others then
    insert into bn_results values ('BN4', false, 'error: ' || sqlerrm);
  end;

  -- BN9: un negocio que no existe → tenant_not_found (en la comprobación y en el resumen).
  begin
    v_ok := false;
    begin
      perform public.tenant_delete_check('f6000000-0000-4000-8000-0000000000ff', 'x');
    exception when others then
      v_ok := sqlerrm like '%tenant_not_found%';
    end;
    insert into bn_results values ('BN9', v_ok, 'check inexistente');
  exception when others then
    insert into bn_results values ('BN9', false, 'error: ' || sqlerrm);
  end;

  -- BN1: pausado, con productos, pedidos, cobros y mensajes → se borra completo.
  begin
    v_out := public.delete_tenant(v_t, 'Bn Borrar');
    select count(*) into v_n from public.tenants where id = v_t;
    select (select count(*) from public.catalog_items where tenant_id = v_t)
         + (select count(*) from public.orders where tenant_id = v_t)
         + (select count(*) from public.order_items where tenant_id = v_t)
         + (select count(*) from public.payments where tenant_id = v_t)
         + (select count(*) from public.messages where tenant_id = v_t)
      into v_n2;
    insert into bn_results values ('BN1', v_n = 0 and v_n2 = 0,
      'negocio=' || v_n || ' restos=' || v_n2 || ' ' || coalesce(v_out::text, 'null'));
  exception when others then
    insert into bn_results values ('BN1', false, 'error: ' || sqlerrm);
  end;

  -- BN5: la auditoría se conserva: la línea vieja queda en blanco (sin negocio) y hay una
  --      línea «tenant_deleted» con el código y el nombre del negocio borrado.
  begin
    select count(*) into v_n from public.audit_log
      where action = 'bn-vieja' and tenant_id is null;
    select count(*) into v_n2 from public.audit_log
      where action = 'tenant_deleted' and tenant_id is null
        and detail->>'slug' = 'bn-borrar' and detail->>'name' = 'Bn Borrar';
    insert into bn_results values ('BN5', v_n = 1 and v_n2 = 1,
      'vieja en blanco=' || v_n || ' tenant_deleted=' || v_n2);
  exception when others then
    insert into bn_results values ('BN5', false, 'error: ' || sqlerrm);
  end;

  -- BN6: el otro negocio queda intacto (aislamiento).
  begin
    select (select count(*) from public.tenants where id = v_t2)
         + (select count(*) from public.catalog_items where tenant_id = v_t2)
         + (select count(*) from public.orders where tenant_id = v_t2)
         + (select count(*) from public.order_items where tenant_id = v_t2)
         + (select count(*) from public.payments where tenant_id = v_t2)
         + (select count(*) from public.messages where tenant_id = v_t2)
      into v_n;
    insert into bn_results values ('BN6', v_n = 6, 'filas del otro negocio=' || v_n);
  exception when others then
    insert into bn_results values ('BN6', false, 'error: ' || sqlerrm);
  end;

  -- BN8: solo service_role puede ejecutar las tres funciones.
  begin
    insert into bn_results values ('BN8',
      not has_function_privilege('anon', 'public.tenant_delete_summary(uuid)', 'execute')
      and not has_function_privilege('authenticated', 'public.tenant_delete_summary(uuid)', 'execute')
      and has_function_privilege('service_role', 'public.tenant_delete_summary(uuid)', 'execute')
      and not has_function_privilege('anon', 'public.tenant_delete_check(uuid, text)', 'execute')
      and not has_function_privilege('authenticated', 'public.tenant_delete_check(uuid, text)', 'execute')
      and has_function_privilege('service_role', 'public.tenant_delete_check(uuid, text)', 'execute')
      and not has_function_privilege('anon', 'public.delete_tenant(uuid, text)', 'execute')
      and not has_function_privilege('authenticated', 'public.delete_tenant(uuid, text)', 'execute')
      and has_function_privilege('service_role', 'public.delete_tenant(uuid, text)', 'execute'),
      'permisos');
  exception when others then
    insert into bn_results values ('BN8', false, 'error: ' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from bn_results order by test_id;

rollback;
