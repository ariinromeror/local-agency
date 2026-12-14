-- =============================================================================
-- Propósito: pruebas de la migración 20261221120000 (aprovecho, conteo y compras por lote).
-- Cómo ejecutar: node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test kitchen_yield
-- Resultado esperado: todas las filas de ky_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK.
-- =============================================================================

begin;

create temporary table ky_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;
grant all on ky_results to public;

do $$
declare
  v_a  uuid := 'fd000000-0000-4000-8000-000000000001';
  v_b  uuid := 'fd000000-0000-4000-8000-000000000002';
  v_cebolla uuid;
  v_huevo uuid;
  v_ajeno uuid;
  v_sopa uuid;
  v_tortilla uuid;
  v_ok boolean;
  v_out jsonb;
  v_bought_before bigint;
  v_bought_after bigint;
  v_cost integer;
  v_rem numeric;
  v_price integer;
begin
  insert into public.tenants (id, slug, name, country_code, status, catalog_source)
  values (v_a, 'ky-a', 'Ky a', 'EC', 'active', 'panel'),
         (v_b, 'ky-b', 'Ky b', 'EC', 'active', 'panel');

  -- KY1: aprovecho por defecto 100 y buy_at vacío.
  begin
    insert into public.kitchen_ingredients (tenant_id, name, unit, price_minor)
    values (v_a, 'Cebolla', 'kg', 500) returning id into v_cebolla;
    insert into public.kitchen_ingredients (tenant_id, name, unit, price_minor)
    values (v_a, 'Huevos', 'ud', null) returning id into v_huevo;
    insert into public.kitchen_ingredients (tenant_id, name, unit, price_minor)
    values (v_b, 'Ajeno', 'kg', 100) returning id into v_ajeno;
    insert into ky_results values ('KY1',
      (select yield_pct = 100 and buy_at is null from public.kitchen_ingredients where id = v_cebolla),
      'aprovecho 100 por defecto');
  end;

  insert into public.kitchen_dishes (tenant_id, name, sale_price_minor)
  values (v_a, 'Sopa', 900) returning id into v_sopa;
  insert into public.kitchen_dishes (tenant_id, name, sale_price_minor)
  values (v_a, 'Tortilla', 700) returning id into v_tortilla;
  insert into public.kitchen_dish_items (tenant_id, dish_id, ingredient_id, quantity)
  values (v_a, v_sopa, v_cebolla, 0.200), (v_a, v_tortilla, v_huevo, 3);

  set local role service_role;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);

  -- KY2: cebolla 0,2 kg, precio 500/kg, aprovecho 70 % → coste 143 y lotes bajan 0,286.
  begin
    reset role;
    update public.kitchen_ingredients set yield_pct = 70 where id = v_cebolla;
    set local role service_role;
    perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
    perform public.record_kitchen_purchase(v_a, v_cebolla, 5, 2500, current_date - 1);
    v_out := public.sell_kitchen_dish(v_a, v_sopa, 1, 'panel', null, current_date);
    select ingredients_cost_minor into v_cost from public.kitchen_sales where id = (v_out ->> 'sale_id')::uuid;
    select remaining into v_rem from public.kitchen_purchases where ingredient_id = v_cebolla;
    insert into ky_results values ('KY2', v_cost = 143 and abs(v_rem - (5 - 0.286)) <= 0.001,
      format('coste %s quedan %s', v_cost, v_rem));
  end;

  -- KY3: ingrediente sin precio → venta con coste 0, sin error.
  begin
    v_out := public.sell_kitchen_dish(v_a, v_tortilla, 1, 'panel', null, current_date);
    select ingredients_cost_minor into v_cost from public.kitchen_sales where id = (v_out ->> 'sale_id')::uuid;
    insert into ky_results values ('KY3', v_out ->> 'status' = 'sold' and v_cost = 0,
      format('coste %s', v_cost));
  end;

  -- KY4: compra por lote, dos líneas: una con total y otra sin → el precio cambia solo en la primera.
  begin
    v_out := public.record_kitchen_purchases(v_a,
      jsonb_build_array(
        jsonb_build_object('ingredient_id', v_cebolla, 'quantity', 2, 'total_minor', 1200),
        jsonb_build_object('ingredient_id', v_huevo, 'quantity', 30, 'total_minor', null)),
      current_date);
    select price_minor into v_price from public.kitchen_ingredients where id = v_cebolla;
    v_ok := v_out ->> 'status' = 'saved'
      and jsonb_array_length(v_out -> 'ids') = 2
      and v_price = 600
      and (select price_minor from public.kitchen_ingredients where id = v_huevo) is null
      and (select total_minor from public.kitchen_purchases where ingredient_id = v_huevo) is null
      and (select kind from public.kitchen_purchases where ingredient_id = v_huevo) = 'compra';
    insert into ky_results values ('KY4', v_ok, format('precio cebolla %s', v_price));
  end;

  -- KY5: una línea de otro negocio → nada guardado.
  begin
    select count(*) into v_bought_before from public.kitchen_purchases where tenant_id = v_a;
    v_out := public.record_kitchen_purchases(v_a,
      jsonb_build_array(
        jsonb_build_object('ingredient_id', v_cebolla, 'quantity', 1, 'total_minor', 100),
        jsonb_build_object('ingredient_id', v_ajeno, 'quantity', 1, 'total_minor', 100)),
      current_date);
    select count(*) into v_bought_after from public.kitchen_purchases where tenant_id = v_a;
    insert into ky_results values ('KY5',
      v_out ->> 'status' = 'not_found' and v_bought_before = v_bought_after
        and (select price_minor from public.kitchen_ingredients where id = v_cebolla) = 600,
      'todo o nada');
  end;

  -- KY6: conteo a 3 kg → existencias 3, precio igual, «Compré» igual.
  begin
    select coalesce(sum(total_minor), 0) into v_bought_before from public.kitchen_purchases
      where tenant_id = v_a and kind = 'compra';
    v_out := public.count_kitchen_stock(v_a,
      jsonb_build_array(jsonb_build_object('ingredient_id', v_cebolla, 'quantity', 3)), current_date);
    v_ok := v_out ->> 'status' = 'saved'
      and (select on_hand from public.kitchen_stock where ingredient_id = v_cebolla) = 3
      and (select price_minor from public.kitchen_ingredients where id = v_cebolla) = 600
      and (select kind from public.kitchen_purchases where ingredient_id = v_cebolla
            order by created_at desc limit 1) = 'conteo'
      and (public.kitchen_period_summary(v_a, current_date - 5, current_date) ->> 'boughtMinor')::bigint
          = v_bought_before;
    insert into ky_results values ('KY6', v_ok, 'conteo pone existencias sin tocar precio ni compré');
  end;

  -- KY7: «agotado» con cantidad bruta: 0,25 kg no alcanza para 0,2 kg al 70 % (bruto 0,286).
  begin
    perform public.count_kitchen_stock(v_a,
      jsonb_build_array(jsonb_build_object('ingredient_id', v_cebolla, 'quantity', 0.25)), current_date);
    v_ok := public.kitchen_dish_sold_out(v_a, v_sopa);
    perform public.count_kitchen_stock(v_a,
      jsonb_build_array(jsonb_build_object('ingredient_id', v_cebolla, 'quantity', 0.3)), current_date);
    v_ok := v_ok and not public.kitchen_dish_sold_out(v_a, v_sopa);
    insert into ky_results values ('KY7', v_ok, 'agotado usa cantidad bruta');
  end;

  -- KY9: venta con rendimiento 30 %: bruto 0,1/0,30 = 0,3333… y dos lotes (0,333 + 5) → sin error y sin tomas de 0.
  begin
    declare v_perejil uuid; v_salsa uuid; v_zero bigint; v_rem2 numeric;
    begin
      insert into public.kitchen_ingredients (tenant_id, name, unit, price_minor, yield_pct)
      values (v_a, 'Perejil', 'kg', 100, 30) returning id into v_perejil;
      insert into public.kitchen_dishes (tenant_id, name, sale_price_minor)
      values (v_a, 'Salsa', 500) returning id into v_salsa;
      insert into public.kitchen_dish_items (tenant_id, dish_id, ingredient_id, quantity)
      values (v_a, v_salsa, v_perejil, 0.1);
      perform public.record_kitchen_purchases(v_a,
        jsonb_build_array(jsonb_build_object('ingredient_id', v_perejil, 'quantity', 0.333)), current_date - 1);
      perform public.record_kitchen_purchases(v_a,
        jsonb_build_array(jsonb_build_object('ingredient_id', v_perejil, 'quantity', 5)), current_date);
      v_out := public.sell_kitchen_dish(v_a, v_salsa, 1, 'panel', null, current_date);
      select count(*) into v_zero from public.kitchen_sale_draws d
        join public.kitchen_sales s on s.id = d.sale_id where s.dish_id = v_salsa and d.quantity <= 0;
      select sum(remaining) into v_rem2 from public.kitchen_purchases where ingredient_id = v_perejil;
      insert into ky_results values ('KY9',
        v_out ->> 'status' = 'sold' and v_zero = 0 and v_out -> 'shortage' = '[]'::jsonb
          and abs(v_rem2 - (5.333 - 0.333)) <= 0.0011,
        format('venta con rendimiento: %s, quedan %s', v_out ->> 'status', v_rem2));
    end;
  end;

  -- KY8: solo service_role ejecuta las funciones nuevas.
  begin
    v_ok := true;
    reset role;
    set local role authenticated;
    begin perform public.record_kitchen_purchases(v_a, '[]'::jsonb, current_date); v_ok := false;
    exception when insufficient_privilege then null; end;
    begin perform public.count_kitchen_stock(v_a, '[]'::jsonb, current_date); v_ok := false;
    exception when insufficient_privilege then null; end;
    reset role;
    insert into ky_results values ('KY8', v_ok, 'permisos');
  end;
end;
$$;

select test_id, passed, detail from ky_results order by test_id;

rollback;
