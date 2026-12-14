-- =============================================================================
-- Propósito: pruebas de la migración 20261213120000 (Mi Cocina: ingredientes, platos, gastos).
-- Cómo ejecutar: node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test mi_cocina
-- Resultado esperado: todas las filas de mc_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: crea negocios efímeros y los deshace al final.
-- =============================================================================

begin;

create temporary table mc_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_a  uuid := 'fb000000-0000-4000-8000-000000000001';
  v_b  uuid := 'fb000000-0000-4000-8000-000000000002';
  v_ua uuid := 'fb000000-0000-4000-8000-0000000000a1';
  v_ub uuid := 'fb000000-0000-4000-8000-0000000000b1';
  v_ia uuid;
  v_ib uuid;
  v_da uuid;
  v_db uuid;
  v_ok boolean;
  v_n  integer;
  v_now timestamptz := now();
  v_out jsonb;
  v_id  uuid;
  v_is  uuid;
begin
  insert into public.tenants (id, slug, name, country_code, status, catalog_source)
  values (v_a, 'mc-a', 'Mc a', 'EC', 'active', 'panel'),
         (v_b, 'mc-b', 'Mc b', 'EC', 'active', 'panel');

  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values
    ('00000000-0000-0000-0000-000000000000', v_ua, 'authenticated', 'authenticated', 'mc-a@ejemplo.com',
     extensions.crypt('x', extensions.gen_salt('bf')), v_now, '{}'::jsonb, '{}'::jsonb, v_now, v_now),
    ('00000000-0000-0000-0000-000000000000', v_ub, 'authenticated', 'authenticated', 'mc-b@ejemplo.com',
     extensions.crypt('x', extensions.gen_salt('bf')), v_now, '{}'::jsonb, '{}'::jsonb, v_now, v_now);
  insert into public.tenant_members (tenant_id, user_id, role)
  values (v_a, v_ua, 'owner'), (v_b, v_ub, 'owner');

  insert into public.kitchen_ingredients (tenant_id, name, unit, price_minor)
  values (v_a, 'Harina', 'kg', 120) returning id into v_ia;
  insert into public.kitchen_ingredients (tenant_id, name, unit, price_minor)
  values (v_b, 'Aceite', 'l', 450) returning id into v_ib;
  insert into public.kitchen_dishes (tenant_id, name, sale_price_minor)
  values (v_a, 'Pizza', 900) returning id into v_da;
  insert into public.kitchen_dishes (tenant_id, name, sale_price_minor)
  values (v_b, 'Ensalada', 700) returning id into v_db;
  insert into public.kitchen_dish_items (tenant_id, dish_id, ingredient_id, quantity)
  values (v_a, v_da, v_ia, 0.250);
  insert into public.kitchen_expenses (tenant_id, kind, amount_minor, spent_on)
  values (v_a, 'luz', 5000, current_date), (v_b, 'gas', 3000, current_date);

  -- MC1: la API no escribe; solo lee las 4 tablas.
  begin
    v_ok := true;
    for v_n in 1..4 loop
      v_ok := v_ok
        and not has_table_privilege('anon', (array['public.kitchen_ingredients','public.kitchen_dishes','public.kitchen_dish_items','public.kitchen_expenses'])[v_n], 'select')
        and has_table_privilege('authenticated', (array['public.kitchen_ingredients','public.kitchen_dishes','public.kitchen_dish_items','public.kitchen_expenses'])[v_n], 'select')
        and not has_table_privilege('authenticated', (array['public.kitchen_ingredients','public.kitchen_dishes','public.kitchen_dish_items','public.kitchen_expenses'])[v_n], 'insert,update,delete');
    end loop;
    insert into mc_results values ('MC1', v_ok, 'permisos de lectura/escritura');
  end;

  -- MC2: un plato no puede usar un ingrediente de otro negocio.
  begin
    v_ok := false;
    begin
      insert into public.kitchen_dish_items (tenant_id, dish_id, ingredient_id, quantity)
      values (v_a, v_da, v_ib, 1);
    exception when foreign_key_violation then v_ok := true;
    end;
    insert into mc_results values ('MC2', v_ok, 'ingrediente de otro negocio rechazado');
  end;

  -- MC3: no se borra un ingrediente en uso; el plato sí se borra con sus líneas.
  begin
    v_ok := false;
    begin
      delete from public.kitchen_ingredients where id = v_ia;
    exception when foreign_key_violation then v_ok := true;
    end;
    delete from public.kitchen_dishes where id = v_da;
    select count(*) into v_n from public.kitchen_dish_items where dish_id = v_da;
    insert into mc_results values ('MC3', v_ok and v_n = 0, format('líneas tras borrar plato = %s', v_n));
  end;

  -- MC4: valores inválidos y nombres repetidos.
  begin
    v_ok := true;
    begin insert into public.kitchen_ingredients (tenant_id, name, unit, price_minor) values (v_a, 'Sal', 'g', 1); v_ok := false; exception when check_violation then null; end;
    begin insert into public.kitchen_ingredients (tenant_id, name, unit, price_minor) values (v_a, 'Sal', 'kg', -1); v_ok := false; exception when check_violation then null; end;
    begin insert into public.kitchen_ingredients (tenant_id, name, unit, price_minor) values (v_a, '  harina ', 'kg', 1); v_ok := false; exception when unique_violation then null; end;
    begin insert into public.kitchen_expenses (tenant_id, kind, amount_minor, spent_on) values (v_a, 'comida', 100, current_date); v_ok := false; exception when check_violation then null; end;
    begin insert into public.kitchen_expenses (tenant_id, kind, amount_minor, spent_on) values (v_a, 'agua', 0, current_date); v_ok := false; exception when check_violation then null; end;
    begin insert into public.kitchen_dish_items (tenant_id, dish_id, ingredient_id, quantity) values (v_b, v_db, v_ib, 0); v_ok := false; exception when check_violation then null; end;
    insert into mc_results values ('MC4', v_ok, 'checks y nombre único');
  end;

  -- MC7–MC11: funciones de owner-api (como service_role).
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);

  -- MC7: crear un plato con sus líneas.
  begin
    insert into public.kitchen_ingredients (tenant_id, name, unit, price_minor)
    values (v_a, 'Sal', 'kg', 80) returning id into v_is;
    v_out := public.save_kitchen_dish(v_a, null, '  Pan  ', 300,
      jsonb_build_array(jsonb_build_object('ingredient_id', v_ia, 'quantity', 0.5),
                        jsonb_build_object('ingredient_id', v_is, 'quantity', 0.01)));
    v_id := (v_out ->> 'id')::uuid;
    select count(*) into v_n from public.kitchen_dish_items where dish_id = v_id;
    insert into mc_results values ('MC7',
      v_out ->> 'status' = 'saved' and v_n = 2
        and (select name from public.kitchen_dishes where id = v_id) = 'Pan',
      format('%s, líneas = %s', v_out, v_n));
  end;

  -- MC8: editar reemplaza las líneas; un plato ajeno es not_found.
  begin
    v_out := public.save_kitchen_dish(v_a, v_id, 'Pan grande', 450,
      jsonb_build_array(jsonb_build_object('ingredient_id', v_is, 'quantity', 0.02)));
    select count(*) into v_n from public.kitchen_dish_items where dish_id = v_id;
    v_ok := v_out ->> 'status' = 'saved' and v_n = 1
      and (select quantity from public.kitchen_dish_items where dish_id = v_id) = 0.02;
    v_out := public.save_kitchen_dish(v_b, v_id, 'Robo', 1, '[]'::jsonb);
    insert into mc_results values ('MC8', v_ok and v_out ->> 'status' = 'not_found'
      and (select name from public.kitchen_dishes where id = v_id) = 'Pan grande',
      format('%s, líneas = %s', v_out, v_n));
  end;

  -- MC9: nombre repetido e ingrediente de otro negocio no guardan nada.
  begin
    v_out := public.save_kitchen_dish(v_a, null, 'PAN GRANDE', 1, '[]'::jsonb);
    v_ok := v_out ->> 'status' = 'name_in_use';
    v_out := public.save_kitchen_dish(v_a, v_id, 'Pan grande', 450,
      jsonb_build_array(jsonb_build_object('ingredient_id', v_ib, 'quantity', 1)));
    select count(*) into v_n from public.kitchen_dish_items where dish_id = v_id;
    insert into mc_results values ('MC9', v_ok and v_out ->> 'status' = 'ingredient_not_found' and v_n = 1,
      format('%s, líneas = %s', v_out, v_n));
  end;

  -- MC10: borrar un ingrediente en uso dice en qué platos; uno ajeno es not_found.
  begin
    v_out := public.delete_kitchen_ingredient(v_a, v_is);
    v_ok := v_out ->> 'status' = 'in_use' and v_out -> 'dishes' = '["Pan grande"]'::jsonb
      and exists (select 1 from public.kitchen_ingredients where id = v_is);
    v_out := public.delete_kitchen_ingredient(v_a, v_ib);
    insert into mc_results values ('MC10', v_ok and v_out ->> 'status' = 'not_found'
      and exists (select 1 from public.kitchen_ingredients where id = v_ib),
      format('%s', v_out));
  end;

  -- MC11: libre se borra; las funciones no son para anon ni authenticated.
  begin
    delete from public.kitchen_dishes where id = v_id;
    v_out := public.delete_kitchen_ingredient(v_a, v_is);
    insert into mc_results values ('MC11', v_out ->> 'status' = 'deleted'
      and not exists (select 1 from public.kitchen_ingredients where id = v_is)
      and not has_function_privilege('authenticated', 'public.save_kitchen_dish(uuid, uuid, text, integer, jsonb)', 'execute')
      and not has_function_privilege('anon', 'public.delete_kitchen_ingredient(uuid, uuid)', 'execute'),
      format('%s', v_out));
  end;

  -- MC5: cada negocio ve solo lo suyo (como miembro autenticado).
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', v_ua::text, 'role', 'authenticated')::text, true);
    execute 'set local role authenticated';
    select (select count(*) from public.kitchen_ingredients where tenant_id = v_b)
         + (select count(*) from public.kitchen_dishes where tenant_id = v_b)
         + (select count(*) from public.kitchen_expenses where tenant_id = v_b)
      into v_n;
    v_ok := v_n = 0 and (select count(*) from public.kitchen_expenses where tenant_id = v_a) = 1;
    execute 'reset role';
    insert into mc_results values ('MC5', v_ok, format('filas de B vistas por A = %s', v_n));
  end;

  -- MC6: borrar el negocio borra todo lo suyo.
  begin
    delete from public.tenants where id = v_b;
    select (select count(*) from public.kitchen_ingredients where tenant_id = v_b)
         + (select count(*) from public.kitchen_dishes where tenant_id = v_b)
         + (select count(*) from public.kitchen_expenses where tenant_id = v_b)
      into v_n;
    insert into mc_results values ('MC6', v_n = 0, format('restos = %s', v_n));
  end;
end;
$$;

select test_id, passed, detail from mc_results order by test_id;

rollback;
