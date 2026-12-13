-- =============================================================================
-- Propósito: pruebas de la migración 20261216120000 (compras, inventario y ventas de Mi Cocina).
-- Cómo ejecutar: node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test kitchen_inventory
-- Resultado esperado: todas las filas de ki_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK.
-- =============================================================================

begin;

create temporary table ki_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;
grant all on ki_results to public;

do $$
declare
  v_a  uuid := 'fe000000-0000-4000-8000-000000000001';
  v_b  uuid := 'fe000000-0000-4000-8000-000000000002';
  v_ua uuid := 'fe000000-0000-4000-8000-0000000000a1';
  v_ub uuid := 'fe000000-0000-4000-8000-0000000000b1';
  v_arroz uuid;
  v_sal uuid;
  v_paella uuid;
  v_ensalada uuid;
  v_ok boolean;
  v_n  integer;
  v_now timestamptz := now();
  v_out jsonb;
  v_p1 uuid;
  v_p2 uuid;
  v_sale uuid;
  v_sale2 uuid;
  v_r1 numeric;
  v_r2 numeric;
begin
  insert into public.tenants (id, slug, name, country_code, status, catalog_source)
  values (v_a, 'ki-a', 'Ki a', 'EC', 'active', 'panel'),
         (v_b, 'ki-b', 'Ki b', 'EC', 'active', 'panel');
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values
    ('00000000-0000-0000-0000-000000000000', v_ua, 'authenticated', 'authenticated', 'ki-a@ejemplo.com',
     extensions.crypt('x', extensions.gen_salt('bf')), v_now, '{}'::jsonb, '{}'::jsonb, v_now, v_now),
    ('00000000-0000-0000-0000-000000000000', v_ub, 'authenticated', 'authenticated', 'ki-b@ejemplo.com',
     extensions.crypt('x', extensions.gen_salt('bf')), v_now, '{}'::jsonb, '{}'::jsonb, v_now, v_now);
  insert into public.tenant_members (tenant_id, user_id, role)
  values (v_a, v_ua, 'owner'), (v_b, v_ub, 'owner');

  insert into public.kitchen_ingredients (tenant_id, name, unit, price_minor)
  values (v_a, 'Arroz', 'kg', 100) returning id into v_arroz;
  insert into public.kitchen_ingredients (tenant_id, name, unit, price_minor)
  values (v_a, 'Sal', 'kg', 50) returning id into v_sal;
  insert into public.kitchen_dishes (tenant_id, name, sale_price_minor)
  values (v_a, 'Paella', 1200) returning id into v_paella;
  insert into public.kitchen_dishes (tenant_id, name, sale_price_minor)
  values (v_a, 'Ensalada', 600) returning id into v_ensalada;
  insert into public.kitchen_dish_items (tenant_id, dish_id, ingredient_id, quantity)
  values (v_a, v_paella, v_arroz, 2.500), (v_a, v_ensalada, v_sal, 0.100);

  set local role service_role;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);

  -- KI1: compra de 5 kg por 1000 → precio del ingrediente 200 y lote con remaining 5.
  begin
    v_out := public.record_kitchen_purchase(v_a, v_arroz, 5, 1000, current_date - 3);
    v_ok := v_out ->> 'status' = 'saved'
      and (select price_minor from public.kitchen_ingredients where id = v_arroz) = 200
      and (select remaining from public.kitchen_purchases where id = (v_out ->> 'id')::uuid) = 5;
    insert into ki_results values ('KI1', v_ok, 'compra fija el precio');
  end;

  -- KI2: dos lotes (2 kg viejo, 3 kg nuevo); vender 1 paella (2,5 kg) → viejo 0, nuevo 2,5.
  begin
    delete from public.kitchen_purchases where tenant_id = v_a;
    v_out := public.record_kitchen_purchase(v_a, v_arroz, 2, 400, current_date - 5);
    v_p1 := (v_out ->> 'id')::uuid;
    v_out := public.record_kitchen_purchase(v_a, v_arroz, 3, 750, current_date - 1);
    v_p2 := (v_out ->> 'id')::uuid;
    v_out := public.sell_kitchen_dish(v_a, v_paella, 1, 'panel', null, current_date);
    v_sale := (v_out ->> 'sale_id')::uuid;
    select remaining into v_r1 from public.kitchen_purchases where id = v_p1;
    select remaining into v_r2 from public.kitchen_purchases where id = v_p2;
    v_ok := v_out ->> 'status' = 'sold' and v_r1 = 0 and v_r2 = 2.5
      and jsonb_array_length(v_out -> 'shortage') = 0;
    insert into ki_results values ('KI2', v_ok, format('viejo %s nuevo %s', v_r1, v_r2));
  end;

  -- KI3: faltante → remaining nunca negativo, shortage anotado y la venta existe.
  begin
    v_out := public.sell_kitchen_dish(v_a, v_paella, 1, 'panel', null, current_date);
    v_sale2 := (v_out ->> 'sale_id')::uuid;
    -- Quedaban 2,5 kg justos: esta venta no falta nada.
    v_ok := v_out ->> 'status' = 'sold'
      and jsonb_array_length(v_out -> 'shortage') = 0
      and not exists (select 1 from public.kitchen_purchases where remaining < 0)
      and exists (select 1 from public.kitchen_sales where id = v_sale2);
    -- La siguiente ya no tiene arroz: falta 2,5 y la venta se registra igual.
    v_out := public.sell_kitchen_dish(v_a, v_paella, 1, 'panel', null, current_date);
    v_ok := v_ok and (v_out -> 'shortage' -> 0 ->> 'missing')::numeric = 2.5
      and (select shortage -> 0 ->> 'ingredient' from public.kitchen_sales where id = (v_out ->> 'sale_id')::uuid) = 'Arroz'
      and not exists (select 1 from public.kitchen_purchases where remaining < 0);
    insert into ki_results values ('KI3', v_ok, 'faltante sin negativos');
  end;

  -- KI4: ingrediente sin compras → no consume ni da faltante.
  begin
    v_out := public.sell_kitchen_dish(v_a, v_ensalada, 2, 'panel', null, current_date);
    v_ok := v_out ->> 'status' = 'sold' and jsonb_array_length(v_out -> 'shortage') = 0
      and (select ingredients_cost_minor from public.kitchen_sales where id = (v_out ->> 'sale_id')::uuid) = 10
      and (select unit_price_minor from public.kitchen_sales where id = (v_out ->> 'sale_id')::uuid) = 600;
    insert into ki_results values ('KI4', v_ok, 'sin inventario llevado');
  end;

  -- KI5: deshacer devuelve los lotes exactos y borra la venta.
  begin
    delete from public.kitchen_sales where tenant_id = v_a;
    update public.kitchen_purchases set remaining = quantity where tenant_id = v_a;
    v_out := public.sell_kitchen_dish(v_a, v_paella, 1, 'panel', null, current_date);
    v_sale := (v_out ->> 'sale_id')::uuid;
    v_out := public.undo_kitchen_sale(v_a, v_sale);
    select remaining into v_r1 from public.kitchen_purchases where id = v_p1;
    select remaining into v_r2 from public.kitchen_purchases where id = v_p2;
    v_ok := v_out ->> 'status' = 'undone' and v_r1 = 2 and v_r2 = 3
      and not exists (select 1 from public.kitchen_sales where id = v_sale);
    v_out := public.undo_kitchen_sale(v_a, v_sale);
    v_ok := v_ok and v_out ->> 'status' = 'not_found';
    insert into ki_results values ('KI5', v_ok, 'deshacer');
  end;

  -- KI6: borrar el plato → la venta sigue con nombre y precio del momento.
  begin
    v_out := public.sell_kitchen_dish(v_a, v_paella, 1, 'panel', null, current_date);
    v_sale := (v_out ->> 'sale_id')::uuid;
    delete from public.kitchen_dish_items where dish_id = v_paella;
    delete from public.kitchen_dishes where id = v_paella;
    v_ok := exists (select 1 from public.kitchen_sales
                    where id = v_sale and dish_name = 'Paella' and unit_price_minor = 1200 and dish_id is null);
    insert into ki_results values ('KI6', v_ok, 'venta sobrevive al plato');
  end;

  -- KI7: plato de otro negocio / inexistente → not_found; cantidad fuera de rango → check.
  begin
    v_out := public.sell_kitchen_dish(v_b, v_ensalada, 1, 'panel', null, current_date);
    v_ok := v_out ->> 'status' = 'not_found';
    begin perform public.sell_kitchen_dish(v_a, v_ensalada, 0, 'panel', null, current_date); v_ok := false;
    exception when check_violation then null; end;
    begin perform public.record_kitchen_purchase(v_a, v_sal, 0, 100, current_date); v_ok := false;
    exception when check_violation then null; end;
    v_out := public.record_kitchen_purchase(v_b, v_sal, 1, 100, current_date);
    v_ok := v_ok and v_out ->> 'status' = 'not_found';
    insert into ki_results values ('KI7', v_ok, 'ajenos y rangos');
  end;

  -- KI8: la vista kitchen_stock marca tracked y on_hand; sin compras tracked = false.
  begin
    reset role;
    v_ok := (select on_hand from public.kitchen_stock where ingredient_id = v_arroz) = 2.5
        and (select tracked from public.kitchen_stock where ingredient_id = v_arroz)
        and not (select tracked from public.kitchen_stock where ingredient_id = v_sal);
    insert into ki_results values ('KI8', v_ok, 'vista de existencias');
  end;

  -- KI9: un miembro lee lo suyo y no lo ajeno; authenticated no ejecuta funciones ni escribe.
  begin
    set local role authenticated;
    perform set_config('request.jwt.claims', json_build_object('sub', v_ua, 'role', 'authenticated')::text, true);
    select count(*) into v_n from public.kitchen_purchases;
    v_ok := v_n = 2;
    perform set_config('request.jwt.claims', json_build_object('sub', v_ub, 'role', 'authenticated')::text, true);
    select count(*) into v_n from public.kitchen_purchases;
    select v_ok and v_n = 0 into v_ok;
    begin perform public.sell_kitchen_dish(v_b, v_ensalada, 1, 'panel', null, current_date); v_ok := false;
    exception when insufficient_privilege then null; end;
    begin perform public.record_kitchen_purchase(v_b, v_sal, 1, 100, current_date); v_ok := false;
    exception when insufficient_privilege then null; end;
    begin perform public.undo_kitchen_sale(v_b, v_sale); v_ok := false;
    exception when insufficient_privilege then null; end;
    begin insert into public.kitchen_sales (tenant_id, dish_name, qty, unit_price_minor, ingredients_cost_minor, source, sold_on)
      values (v_b, 'x', 1, 1, 1, 'panel', current_date); v_ok := false;
    exception when insufficient_privilege then null; end;
    reset role;
    insert into ki_results values ('KI9', v_ok, 'RLS y permisos');
  end;

  -- KI10: borrar el negocio borra compras y ventas.
  begin
    delete from public.tenants where id = v_a;
    select count(*) into v_n from (
      select 1 from public.kitchen_purchases where tenant_id = v_a
      union all select 1 from public.kitchen_sales where tenant_id = v_a) t;
    insert into ki_results values ('KI10', v_n = 0, format('restos = %s', v_n));
  end;
end;
$$;

select test_id, passed, detail from ki_results order by test_id;

rollback;
