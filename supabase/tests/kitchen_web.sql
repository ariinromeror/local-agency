-- =============================================================================
-- Propósito: pruebas de la migración 20261218120000 (carta web desde Platos y pedidos web).
-- Cómo ejecutar: node --env-file=.env.local ops/apply-migrations.mjs --test kitchen_web
-- Resultado esperado: todas las filas de kw_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK.
-- =============================================================================

begin;

create temporary table kw_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;
grant all on kw_results to public;

do $$
declare
  v_a  uuid := 'fd000000-0000-4000-8000-000000000001';
  v_arroz uuid;
  v_sal uuid;
  v_paella uuid;
  v_ensalada uuid;
  v_ok boolean;
  v_out jsonb;
  v_now timestamptz := timezone('utc', now());
  v_row record;
  v_n integer;
begin
  insert into public.tenants (id, slug, name, country_code, status, paid_until, catalog_source)
  values (v_a, 'kw-a', 'Kw a', 'EC', 'active', v_now + interval '10 days', 'panel');

  perform set_config('request.jwt.claim.role', 'service_role', true);

  insert into public.kitchen_ingredients (tenant_id, name, unit, price_minor)
  values (v_a, 'Arroz', 'kg', 100) returning id into v_arroz;
  insert into public.kitchen_ingredients (tenant_id, name, unit, price_minor)
  values (v_a, 'Sal', 'kg', 50) returning id into v_sal;

  -- KW1: guardar un plato crea su espejo en la carta (precio, categoría, activo).
  begin
    v_out := public.save_kitchen_dish(v_a, null, 'Paella', 1200,
      jsonb_build_array(jsonb_build_object('ingredient_id', v_arroz, 'quantity', 2.5)));
    v_paella := (v_out ->> 'id')::uuid;
    select * into v_row from public.catalog_items where tenant_id = v_a and sku = 'plato-' || v_paella;
    v_ok := found and v_row.price_minor = 1200 and v_row.active and v_row.category = 'Platos'
      and v_row.name = 'Paella';
    insert into kw_results values ('KW1', v_ok, 'espejo creado');
  end;

  -- KW2: cambiar el precio cambia el espejo; la web lo ve en panel_store_catalog.
  begin
    perform public.save_kitchen_dish(v_a, v_paella, 'Paella', 1300,
      jsonb_build_array(jsonb_build_object('ingredient_id', v_arroz, 'quantity', 2.5)));
    v_ok := (select price_minor from public.catalog_items where tenant_id = v_a and sku = 'plato-' || v_paella) = 1300
      and (select count(*) from public.panel_store_catalog(v_a) where sku = 'plato-' || v_paella and price_minor = 1300) = 1;
    insert into kw_results values ('KW2', v_ok, 'precio y carta');
  end;

  -- KW3: ingrediente nunca comprado → nunca agotado (Review Focus 2); Vender no lo apaga.
  begin
    perform public.sell_kitchen_dish(v_a, v_paella, 5, 'panel', null, current_date);
    v_ok := (select active from public.catalog_items where tenant_id = v_a and sku = 'plato-' || v_paella);
    insert into kw_results values ('KW3', v_ok, 'sin inventario no agota');
  end;

  -- KW4: comprar 5 kg y vender hasta que no alcance → inactivo; comprar más → activo.
  begin
    delete from public.kitchen_sales where tenant_id = v_a;
    perform public.record_kitchen_purchase(v_a, v_arroz, 5, 1000, current_date);
    v_ok := (select active from public.catalog_items where tenant_id = v_a and sku = 'plato-' || v_paella);
    perform public.sell_kitchen_dish(v_a, v_paella, 1, 'panel', null, current_date); -- quedan 2,5: alcanza
    v_ok := v_ok and (select active from public.catalog_items where tenant_id = v_a and sku = 'plato-' || v_paella);
    v_out := public.sell_kitchen_dish(v_a, v_paella, 1, 'panel', null, current_date); -- quedan 0
    v_ok := v_ok and not (select active from public.catalog_items where tenant_id = v_a and sku = 'plato-' || v_paella)
      and (select count(*) from public.panel_store_catalog(v_a) where sku = 'plato-' || v_paella) = 0;
    perform public.undo_kitchen_sale(v_a, (v_out ->> 'sale_id')::uuid);
    v_ok := v_ok and (select active from public.catalog_items where tenant_id = v_a and sku = 'plato-' || v_paella);
    perform public.sell_kitchen_dish(v_a, v_paella, 1, 'panel', null, current_date);
    perform public.record_kitchen_purchase(v_a, v_arroz, 5, 1000, current_date);
    v_ok := v_ok and (select active from public.catalog_items where tenant_id = v_a and sku = 'plato-' || v_paella);
    insert into kw_results values ('KW4', v_ok, 'agotado y de vuelta');
  end;

  -- KW5: «no se ve en la web» borra el espejo; volver a encenderlo lo recrea; borrar el plato lo quita.
  begin
    v_out := public.set_kitchen_dish_web(v_a, v_paella, false);
    v_ok := v_out ->> 'status' = 'saved'
      and not exists (select 1 from public.catalog_items where tenant_id = v_a and sku = 'plato-' || v_paella);
    perform public.set_kitchen_dish_web(v_a, v_paella, true);
    v_ok := v_ok and exists (select 1 from public.catalog_items where tenant_id = v_a and sku = 'plato-' || v_paella);
    v_out := public.save_kitchen_dish(v_a, null, 'Ensalada', 600,
      jsonb_build_array(jsonb_build_object('ingredient_id', v_sal, 'quantity', 0.1)));
    v_ensalada := (v_out ->> 'id')::uuid;
    v_ok := v_ok and exists (select 1 from public.catalog_items where tenant_id = v_a and sku = 'plato-' || v_ensalada);
    delete from public.kitchen_dishes where id = v_ensalada;
    v_ok := v_ok and not exists (select 1 from public.catalog_items where tenant_id = v_a and sku = 'plato-' || v_ensalada);
    v_ok := v_ok and (public.set_kitchen_dish_web(v_a, gen_random_uuid(), true) ->> 'status') = 'not_found';
    insert into kw_results values ('KW5', v_ok, 'mostrar, ocultar y borrar');
  end;

  -- KW6: pedido web de 2 paellas con precio vivo distinto al del build: recibir no vende;
  --      confirmar crea la venta con el precio del pedido y descuenta lotes; repetir no duplica.
  begin
    delete from public.kitchen_sales where tenant_id = v_a;
    update public.kitchen_purchases set remaining = quantity where tenant_id = v_a;
    perform public.create_order(v_a, 'KW-0001', '593000000001', 'Ana', 'pickup', null, 2800, 'web',
      jsonb_build_array(jsonb_build_object('sku', 'plato-' || v_paella, 'qty', 2,
        'unit_price_minor', 1400, 'name', 'Paella')));
    v_ok := (select count(*) from public.kitchen_sales where tenant_id = v_a) = 0;
    v_out := public.confirm_order(v_a, 'KW-0001', false);
    select count(*) into v_n from public.kitchen_sales where tenant_id = v_a and source = 'web';
    v_ok := v_ok and v_out ->> 'status' = 'confirmed' and v_n = 1
      and (select qty from public.kitchen_sales where tenant_id = v_a) = 2
      and (select unit_price_minor from public.kitchen_sales where tenant_id = v_a) = 1400
      and (select sum(remaining) from public.kitchen_purchases where tenant_id = v_a) = 10 - 5;
    v_out := public.confirm_order(v_a, 'KW-0001', false);
    v_ok := v_ok and v_out ->> 'status' = 'already_confirmed'
      and (select count(*) from public.kitchen_sales where tenant_id = v_a) = 1;
    insert into kw_results values ('KW6', v_ok, 'pedido web descuenta al confirmar');
  end;

  -- KW7: un pedido con un plato borrado o un producto normal no rompe la confirmación.
  begin
    perform public.create_order(v_a, 'KW-0002', '593000000001', 'Ana', 'pickup', null, 1500, 'web',
      jsonb_build_array(
        jsonb_build_object('sku', 'plato-' || gen_random_uuid(), 'qty', 1, 'unit_price_minor', 500, 'name', 'Viejo'),
        jsonb_build_object('sku', 'plato-xyz', 'qty', 1, 'unit_price_minor', 500, 'name', 'Raro'),
        jsonb_build_object('sku', 'AGUA', 'qty', 1, 'unit_price_minor', 500, 'name', 'Agua')));
    v_out := public.confirm_order(v_a, 'KW-0002', false);
    v_ok := v_out ->> 'status' = 'confirmed'
      and (select count(*) from public.kitchen_sales where tenant_id = v_a) = 1;
    insert into kw_results values ('KW7', v_ok, 'líneas que no son platos');
  end;

  -- KW8: borrar el negocio no deja espejos.
  begin
    delete from public.tenants where id = v_a;
    select count(*) into v_n from public.catalog_items where tenant_id = v_a;
    insert into kw_results values ('KW8', v_n = 0, format('restos = %s', v_n));
  end;
end;
$$;

select test_id, passed, detail from kw_results order by test_id;

rollback;
