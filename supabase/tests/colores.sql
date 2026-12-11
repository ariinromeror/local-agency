-- =============================================================================
-- Propósito: pruebas de la migración 20261125120000 (colores, Boutique Task 13):
--   catalog_variant_keys (colores × tallas), save_catalog_item con mapa «Negro|S» y con
--   p_image_colors, confirm_order con pedidos {"color","talla"} (y los viejos {"opcion"}),
--   import_catalog_items sobre un producto con colores y panel_store_catalog con image_colors.
-- Cómo ejecutar: SQL Editor del proyecto de desarrollo, node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test colores
-- Resultado esperado: todas las filas de co_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: crea un negocio efímero y lo deshace al final.
-- =============================================================================

begin;

create temporary table co_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_t      uuid := 'f7000000-0000-4000-8000-000000000001';
  v_now    timestamptz := timezone('utc', now());
  v_opts   jsonb := '{"Opciones":["S","M"],"Colores":["Negro","Rojo"]}';
  v_map    jsonb := '{"Negro|S":3,"Negro|M":2,"Rojo|S":1,"Rojo|M":4}';
  v_json   jsonb;
  v_out    jsonb;
  v_row    record;
  v_upd    timestamptz;
  v_mark   timestamptz;
  v_res    text;
begin
  insert into public.tenants (id, slug, name, country_code, status, paid_until, catalog_source)
  values (v_t, 'co-t', 'Co t', 'EC', 'active', v_now + interval '10 days', 'panel');

  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- CO1: guardar Negro/Rojo × S/M con el mapa completo → stock = suma.
  begin
    v_json := public.save_catalog_item(v_t, 'CO1', 'Camiseta', 1000, 'USD', 'Ropa', null, v_opts,
      null, true, null, null, false, null, v_map, false);
    select stock, option_stock into v_row from public.catalog_items where tenant_id = v_t and sku = 'CO1';
    insert into co_results values ('CO1',
      v_json ->> 'status' = 'saved' and v_row.stock = 10 and v_row.option_stock = v_map
        and public.catalog_variant_keys(v_opts) = array['Negro|S','Negro|M','Rojo|S','Rojo|M']
        and public.catalog_variant_keys('{"Colores":["Negro"]}') = array['Negro']
        and public.catalog_variant_keys('{"Opciones":["S"]}') = array['S']
        and public.catalog_variant_keys('{}') = '{}',
      format('salida=%s stock=%s mapa=%s', v_json ->> 'status', v_row.stock, v_row.option_stock));
  exception when others then
    insert into co_results values ('CO1', false, 'error: ' || sqlerrm);
  end;

  -- CO2: un mapa sin «Rojo|M» (o con tallas sueltas) no coincide con las variantes.
  begin
    v_json := public.save_catalog_item(v_t, 'CO2', 'Camisa', 1000, 'USD', 'Ropa', null, v_opts,
      null, true, null, null, false, null, '{"Negro|S":3,"Negro|M":2,"Rojo|S":1}'::jsonb, false);
    v_res := format('sin Rojo|M=%s', v_json ->> 'status');
    insert into co_results values ('CO2',
      v_json ->> 'status' = 'option_stock_mismatch'
        and (select count(*) from public.catalog_items where tenant_id = v_t and sku = 'CO2') = 0
        and public.save_catalog_item(v_t, 'CO2', 'Camisa', 1000, 'USD', 'Ropa', null, v_opts,
              null, true, null, null, false, null, '{"S":1,"M":2}'::jsonb, false) ->> 'status'
            = 'option_stock_mismatch',
      v_res);
  exception when others then
    insert into co_results values ('CO2', false, 'error: ' || sqlerrm);
  end;

  -- CO3: un pedido con color y talla baja solo «Negro|M».
  begin
    perform public.save_catalog_item(v_t, 'CO3', 'Blusa', 1000, 'USD', 'Ropa', null, v_opts,
      null, true, null, null, false, null, v_map, false);
    perform public.create_order(v_t, 'PED-CO000003', '593990000003', 'Ana', 'pickup', null, 1000, 'web',
      '[{"sku":"CO3","qty":1,"unit_price_minor":1000,"options":{"color":"Negro","talla":"M"}}]');
    v_json := public.confirm_order(v_t, 'PED-CO000003');
    select stock, option_stock into v_row from public.catalog_items where tenant_id = v_t and sku = 'CO3';
    insert into co_results values ('CO3',
      v_json ->> 'status' = 'confirmed' and v_json -> 'short' = '[]'::jsonb and v_row.stock = 9
        and v_row.option_stock = '{"Negro|S":3,"Negro|M":1,"Rojo|S":1,"Rojo|M":4}'::jsonb,
      format('estado=%s stock=%s mapa=%s', v_json ->> 'status', v_row.stock, v_row.option_stock));
  exception when others then
    insert into co_results values ('CO3', false, 'error: ' || sqlerrm);
  end;

  -- CO4: un pedido viejo {"opcion":"M"} sobre un producto solo con tallas baja «M».
  begin
    perform public.save_catalog_item(v_t, 'CO4', 'Falda', 1000, 'USD', 'Ropa', null,
      '{"Opciones":["S","M"]}'::jsonb, null, true, null, null, false, null,
      '{"S":3,"M":2}'::jsonb, false);
    perform public.create_order(v_t, 'PED-CO000004', '593990000004', 'Ana', 'pickup', null, 1000, 'web',
      '[{"sku":"CO4","qty":1,"unit_price_minor":1000,"options":{"opcion":"M"}}]');
    v_json := public.confirm_order(v_t, 'PED-CO000004');
    select stock, option_stock into v_row from public.catalog_items where tenant_id = v_t and sku = 'CO4';
    insert into co_results values ('CO4',
      v_json ->> 'status' = 'confirmed' and v_row.stock = 4
        and v_row.option_stock = '{"S":3,"M":1}'::jsonb
        and public.order_line_option('{"color":"Negro"}'::jsonb, v_map) = 'Negro'
        and public.order_line_option('{"opcion":"M"}'::jsonb, '{"S":1,"M":1}'::jsonb) = 'M',
      format('estado=%s stock=%s mapa=%s', v_json ->> 'status', v_row.stock, v_row.option_stock));
  exception when others then
    insert into co_results values ('CO4', false, 'error: ' || sqlerrm);
  end;

  -- CO5: quitar el color Rojo mandando el mapa nuevo → guarda sin claves de Rojo.
  begin
    select updated_at into v_upd from public.catalog_items where tenant_id = v_t and sku = 'CO1';
    v_json := public.save_catalog_item(v_t, 'CO1', 'Camiseta', 1000, 'USD', 'Ropa', null,
      '{"Opciones":["S","M"],"Colores":["Negro"]}'::jsonb, null, true, null, v_upd, false, null,
      '{"Negro|S":3,"Negro|M":2}'::jsonb, false);
    select stock, option_stock into v_row from public.catalog_items where tenant_id = v_t and sku = 'CO1';
    insert into co_results values ('CO5',
      v_json ->> 'status' = 'saved' and v_row.stock = 5
        and v_row.option_stock = '{"Negro|S":3,"Negro|M":2}'::jsonb,
      format('salida=%s stock=%s mapa=%s', v_json ->> 'status', v_row.stock, v_row.option_stock));
  exception when others then
    insert into co_results values ('CO5', false, 'error: ' || sqlerrm);
  end;

  -- CO6: importar una fila sin colores sobre un producto con colores: queda solo con tallas y un
  -- mapa válido (y sin fotos por color); un mapa con claves de color sobre esa fila es un error.
  begin
    perform public.save_catalog_item(v_t, 'CO6', 'Vestido', 1000, 'USD', 'Ropa', null, v_opts,
      null, true, null, null, false,
      '["https://x/a.jpg","https://x/b.jpg"]'::jsonb, v_map, false, null, null,
      '{"https://x/b.jpg":"Rojo"}'::jsonb);
    v_out := public.import_catalog_items(v_t, '[
      {"sku":"CO6","name":"Vestido","price_minor":1000,"category":"Ropa","options":{"Opciones":["S","M"]},
       "image_urls":["https://x/a.jpg","https://x/b.jpg"],"stock":null,"option_stock":{"S":1,"M":2}}
    ]'::jsonb, false);
    select stock, options, option_stock, image_colors into v_row
      from public.catalog_items where tenant_id = v_t and sku = 'CO6';
    v_res := format('importar=%s stock=%s opciones=%s mapa=%s fotos=%s', v_out ->> 'status',
      v_row.stock, v_row.options, v_row.option_stock, v_row.image_colors);
    if not (v_out ->> 'status' = 'ok' and v_row.stock = 3
            and v_row.options = '{"Opciones":["S","M"]}'::jsonb
            and v_row.option_stock = '{"S":1,"M":2}'::jsonb
            and v_row.image_colors = '{}'::jsonb) then
      raise exception '%', v_res;
    end if;
    v_out := public.import_catalog_items(v_t, '[
      {"sku":"CO6","name":"Vestido","price_minor":1000,"category":"Ropa","options":{"Opciones":["S","M"]},
       "image_urls":["https://x/a.jpg"],"stock":null,"option_stock":{"Negro|S":1,"Negro|M":2}}
    ]'::jsonb, false);
    select option_stock into v_row from public.catalog_items where tenant_id = v_t and sku = 'CO6';
    insert into co_results values ('CO6',
      v_out ->> 'status' = 'rejected' and v_out #>> '{rows,0,error}' = 'option_stock_mismatch'
        and v_row.option_stock = '{"S":1,"M":2}'::jsonb,
      v_res || format('; mapa de colores=%s %s', v_out ->> 'status', v_out #>> '{rows,0,error}'));
  exception when others then
    insert into co_results values ('CO6', false, 'error: ' || sqlerrm);
  end;

  -- CO7: la tienda recibe image_colors y sold_out_options con «Negro|M» cuando está en 0.
  begin
    perform public.save_catalog_item(v_t, 'CO7', 'Chaqueta', 1000, 'USD', 'Ropa', null, v_opts,
      null, true, null, null, false,
      '["https://x/a.jpg","https://x/b.jpg"]'::jsonb,
      '{"Negro|S":3,"Negro|M":0,"Rojo|S":1,"Rojo|M":4}'::jsonb, false, null, null,
      '{"https://x/b.jpg":"Rojo"}'::jsonb);
    select image_colors, sold_out_options into v_row
      from public.panel_store_catalog(v_t) where sku = 'CO7';
    insert into co_results values ('CO7',
      v_row.image_colors = '{"https://x/b.jpg":"Rojo"}'::jsonb
        and v_row.sold_out_options = array['Negro|M'],
      format('fotos=%s agotadas=%s', v_row.image_colors, v_row.sold_out_options));
  exception when others then
    insert into co_results values ('CO7', false, 'error: ' || sqlerrm);
  end;

  -- CO8: image_colors con una URL que no está en las fotos, o con un color que no existe, no se guarda.
  begin
    v_json := public.save_catalog_item(v_t, 'CO8', 'Bufanda', 1000, 'USD', 'Ropa', null, v_opts,
      null, true, null, null, false, '["https://x/a.jpg"]'::jsonb, v_map, false, null, null,
      '{"https://x/otra.jpg":"Negro"}'::jsonb);
    v_res := format('url ajena=%s', v_json ->> 'status');
    insert into co_results values ('CO8',
      v_json ->> 'status' = 'image_colors_mismatch'
        and public.save_catalog_item(v_t, 'CO8', 'Bufanda', 1000, 'USD', 'Ropa', null, v_opts,
              null, true, null, null, false, '["https://x/a.jpg"]'::jsonb, v_map, false, null, null,
              '{"https://x/a.jpg":"Verde"}'::jsonb) ->> 'status' = 'image_colors_mismatch'
        and (select count(*) from public.catalog_items where tenant_id = v_t and sku = 'CO8') = 0,
      v_res);
  exception when others then
    insert into co_results values ('CO8', false, 'error: ' || sqlerrm);
  end;

  -- CO9: cambiar solo la foto de un color cuenta como «cambio sin publicar».
  begin
    update public.tenants set panel_changed_at = null where id = v_t;
    update public.catalog_items set image_colors = '{"https://x/a.jpg":"Negro"}'::jsonb
      where tenant_id = v_t and sku = 'CO7';
    select panel_changed_at into v_mark from public.tenants where id = v_t;
    insert into co_results values ('CO9', v_mark is not null, format('marca=%s', v_mark));
  exception when others then
    insert into co_results values ('CO9', false, 'error: ' || sqlerrm);
  end;

  -- CO10: image_colors debe ser un objeto y los permisos de las funciones nuevas siguen cerrados.
  begin
    v_res := '';
    begin
      update public.catalog_items set image_colors = '[1]'::jsonb where tenant_id = v_t and sku = 'CO7';
      v_res := 'aceptó una lista';
    exception when check_violation then v_res := 'rechazó la lista';
    end;
    insert into co_results values ('CO10',
      v_res = 'rechazó la lista'
        and not has_function_privilege('anon', 'public.catalog_variant_keys(jsonb)', 'execute')
        and not has_function_privilege('authenticated', 'public.catalog_variant_keys(jsonb)', 'execute')
        and has_function_privilege('service_role',
              'public.save_catalog_item(uuid,text,text,integer,text,text,text,jsonb,text,boolean,integer,timestamptz,boolean,jsonb,jsonb,boolean,integer,integer,jsonb)',
              'execute')
        and not has_function_privilege('anon',
              'public.save_catalog_item(uuid,text,text,integer,text,text,text,jsonb,text,boolean,integer,timestamptz,boolean,jsonb,jsonb,boolean,integer,integer,jsonb)',
              'execute'),
      v_res);
  exception when others then
    insert into co_results values ('CO10', false, 'error: ' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from co_results order by test_id;

rollback;
