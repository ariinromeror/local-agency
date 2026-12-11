-- =============================================================================
-- Propósito: pruebas de la migración 20261128120000 (CRM, inventario completo, paso 17):
--   tenants.photo_quota (tope de fotos por negocio, antes fijo en 300) y import_catalog_items
--   con sale_price_minor, low_stock_alert e image_colors.
-- Cómo ejecutar: node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test crm_inventario_completo
-- Resultado esperado: todas las filas de ci_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: crea negocios efímeros y los deshace al final.
-- =============================================================================

begin;

create temporary table ci_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_t     uuid := 'f8000000-0000-4000-8000-000000000001';
  v_u     uuid := 'f8000000-0000-4000-8000-000000000002';
  v_out   jsonb;
  v_left  integer;
  v_row   record;
  v_err   text;
  v_opts  jsonb := '{"Colores":["Negro","Rojo"]}';
begin
  insert into public.tenants (id, slug, name, country_code, status, catalog_source)
  values (v_t, 'ci-t', 'Ci t', 'EC', 'active', 'panel'),
         (v_u, 'ci-u', 'Ci u', 'EC', 'active', 'panel');

  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- CI1: el cupo de fotos sale de photo_quota (por defecto 300).
  begin
    insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, category, image_urls)
    values (v_t, 'P-1', 'P', 100, 'USD', 'Otros', array['https://x/a.jpg', 'https://x/b.jpg']);
    update public.tenants set photo_quota = 2 where id = v_t;
    v_left := public.catalog_photo_quota_left(v_t);
    insert into ci_results values ('CI1.a', v_left = 0, format('cupo con tope 2 = %s', v_left));
    update public.tenants set photo_quota = 1400 where id = v_t;
    v_left := public.catalog_photo_quota_left(v_t);
    insert into ci_results values ('CI1.b', v_left = 1398, format('cupo con tope 1400 = %s', v_left));
    insert into ci_results values ('CI1.c',
      (select photo_quota from public.tenants where id = v_u) = 300
        and public.catalog_photo_quota_left(v_u) = 300,
      'por defecto 300');
  exception when others then
    insert into ci_results values ('CI1', false, 'error: ' || sqlerrm);
  end;

  -- CI2: el tope tiene que estar entre 0 y 5000.
  begin
    v_err := null;
    begin
      update public.tenants set photo_quota = 5001 where id = v_t;
    exception when check_violation then v_err := 'check';
    end;
    begin
      update public.tenants set photo_quota = -1 where id = v_t;
    exception when check_violation then v_err := coalesce(v_err, '') || '+neg';
    end;
    insert into ci_results values ('CI2', v_err = 'check+neg', coalesce(v_err, 'sin error'));
  exception when others then
    insert into ci_results values ('CI2', false, 'error: ' || sqlerrm);
  end;

  -- CI3: oferta menor al precio se guarda; igual o mayor deja la fila con invalid_sale_price.
  begin
    v_out := public.import_catalog_items(v_t, jsonb_build_array(jsonb_build_object(
      'sku', 'CI3', 'name', 'Jean', 'price_minor', 1000, 'category', 'Ropa',
      'image_urls', jsonb_build_array('https://x/a.jpg'), 'sale_price_minor', 800)));
    select sale_price_minor into v_row from public.catalog_items where tenant_id = v_t and sku = 'CI3';
    insert into ci_results values ('CI3.a',
      v_out ->> 'status' = 'ok' and v_row.sale_price_minor = 800,
      format('estado=%s oferta=%s', v_out ->> 'status', v_row.sale_price_minor));

    v_out := public.import_catalog_items(v_t, jsonb_build_array(
      jsonb_build_object('sku', 'CI3B', 'name', 'Jean', 'price_minor', 1000, 'category', 'Ropa',
        'image_urls', jsonb_build_array('https://x/a.jpg'), 'sale_price_minor', 1000),
      jsonb_build_object('sku', 'CI3C', 'name', 'Jean', 'price_minor', 1000, 'category', 'Ropa',
        'image_urls', jsonb_build_array('https://x/a.jpg'), 'sale_price_minor', 0),
      jsonb_build_object('sku', 'CI3D', 'name', 'Jean', 'price_minor', 1000, 'category', 'Ropa',
        'image_urls', jsonb_build_array('https://x/a.jpg'), 'sale_price_minor', '"800"'::jsonb)));
    insert into ci_results values ('CI3.b',
      coalesce(v_out ->> 'status' = 'rejected', false)
        and v_out #>> '{rows,0,error}' = 'invalid_sale_price'
        and v_out #>> '{rows,1,error}' = 'invalid_sale_price'
        and v_out #>> '{rows,2,error}' = 'invalid_sale_price',
      v_out::text);

    -- null a propósito quita la oferta.
    v_out := public.import_catalog_items(v_t, jsonb_build_array(jsonb_build_object(
      'sku', 'CI3', 'name', 'Jean', 'price_minor', 1000, 'category', 'Ropa',
      'image_urls', jsonb_build_array('https://x/a.jpg'), 'sale_price_minor', null)));
    select sale_price_minor into v_row from public.catalog_items where tenant_id = v_t and sku = 'CI3';
    insert into ci_results values ('CI3.c', v_row.sale_price_minor is null and v_out #>> '{rows,0,status}' = 'updated',
      format('oferta=%s fila=%s', v_row.sale_price_minor, v_out #>> '{rows,0,status}'));
  exception when others then
    insert into ci_results values ('CI3', false, 'error: ' || sqlerrm);
  end;

  -- CI4: aviso de poco stock fuera de 1..1000000 o no entero → invalid_low_stock.
  begin
    v_out := public.import_catalog_items(v_t, jsonb_build_array(
      jsonb_build_object('sku', 'CI4A', 'name', 'Jean', 'price_minor', 1000, 'category', 'Ropa',
        'image_urls', jsonb_build_array('https://x/a.jpg'), 'low_stock_alert', -1),
      jsonb_build_object('sku', 'CI4B', 'name', 'Jean', 'price_minor', 1000, 'category', 'Ropa',
        'image_urls', jsonb_build_array('https://x/a.jpg'), 'low_stock_alert', 0),
      jsonb_build_object('sku', 'CI4C', 'name', 'Jean', 'price_minor', 1000, 'category', 'Ropa',
        'image_urls', jsonb_build_array('https://x/a.jpg'), 'low_stock_alert', 2.5)));
    insert into ci_results values ('CI4.a',
      v_out #>> '{rows,0,error}' = 'invalid_low_stock'
        and v_out #>> '{rows,1,error}' = 'invalid_low_stock'
        and v_out #>> '{rows,2,error}' = 'invalid_low_stock',
      v_out::text);
    v_out := public.import_catalog_items(v_t, jsonb_build_array(jsonb_build_object(
      'sku', 'CI4D', 'name', 'Jean', 'price_minor', 1000, 'category', 'Ropa',
      'image_urls', jsonb_build_array('https://x/a.jpg'), 'low_stock_alert', 3)));
    select low_stock_alert into v_row from public.catalog_items where tenant_id = v_t and sku = 'CI4D';
    insert into ci_results values ('CI4.b', v_out ->> 'status' = 'ok' and v_row.low_stock_alert = 3,
      format('aviso=%s', v_row.low_stock_alert));
  exception when others then
    insert into ci_results values ('CI4', false, 'error: ' || sqlerrm);
  end;

  -- CI5: image_colors se limpia contra las fotos y los colores de la fila.
  begin
    v_out := public.import_catalog_items(v_t, jsonb_build_array(jsonb_build_object(
      'sku', 'CI5', 'name', 'Camiseta', 'price_minor', 1000, 'category', 'Ropa', 'options', v_opts,
      'image_urls', jsonb_build_array('https://x/a.jpg', 'https://x/b.jpg'),
      'image_colors', jsonb_build_object(
        'https://x/a.jpg', 'Negro',
        'https://x/otra.jpg', 'Rojo',
        'https://x/b.jpg', 'Verde'))));
    select image_colors into v_row from public.catalog_items where tenant_id = v_t and sku = 'CI5';
    insert into ci_results values ('CI5',
      v_out ->> 'status' = 'ok' and v_row.image_colors = '{"https://x/a.jpg":"Negro"}'::jsonb,
      format('estado=%s colores=%s', v_out ->> 'status', v_row.image_colors));
  exception when others then
    insert into ci_results values ('CI5', false, 'error: ' || sqlerrm);
  end;

  -- CI6: una fila sin las claves nuevas no toca oferta, aviso ni fotos por color de un producto que ya las tiene.
  begin
    perform public.save_catalog_item(v_t, 'CI6', 'Blusa', 1000, 'USD', 'Ropa', null, v_opts,
      null, true, null, null, false, null, null, false, 700, 5, '{}'::jsonb);
    update public.catalog_items set image_urls = array['https://x/a.jpg'],
      image_colors = '{"https://x/a.jpg":"Rojo"}'::jsonb where tenant_id = v_t and sku = 'CI6';
    v_out := public.import_catalog_items(v_t, jsonb_build_array(jsonb_build_object(
      'sku', 'CI6', 'name', 'Blusa', 'price_minor', 1000, 'category', 'Ropa', 'options', v_opts,
      'image_urls', jsonb_build_array('https://x/a.jpg'))));
    select sale_price_minor, low_stock_alert, image_colors into v_row
      from public.catalog_items where tenant_id = v_t and sku = 'CI6';
    insert into ci_results values ('CI6',
      v_out #>> '{rows,0,status}' = 'unchanged' and v_row.sale_price_minor = 700
        and v_row.low_stock_alert = 5 and v_row.image_colors = '{"https://x/a.jpg":"Rojo"}'::jsonb,
      format('fila=%s oferta=%s aviso=%s colores=%s', v_out #>> '{rows,0,status}',
        v_row.sale_price_minor, v_row.low_stock_alert, v_row.image_colors));

    -- Y si el precio sube a 700 o más, la oferta que ya no es menor al precio nuevo no deja guardar con error de base.
  exception when others then
    insert into ci_results values ('CI6', false, 'error: ' || sqlerrm);
  end;

  -- CI7: permisos intactos (solo service_role).
  begin
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    v_err := null;
    begin
      perform public.import_catalog_items(v_t, '[]'::jsonb, true);
    exception when others then v_err := sqlerrm;
    end;
    insert into ci_results values ('CI7',
      v_err like '%only service_role%'
        and not has_function_privilege('anon', 'public.catalog_photo_quota_left(uuid)', 'execute')
        and not has_function_privilege('authenticated', 'public.import_catalog_items(uuid,jsonb,boolean)', 'execute'),
      coalesce(v_err, 'sin error'));
  exception when others then
    insert into ci_results values ('CI7', false, 'error: ' || sqlerrm);
  end;

  -- CI8: la lista de negocios trae el tope de fotos de cada uno.
  begin
    perform set_config('request.jwt.claim.role', 'service_role', true);
    update public.tenants set photo_quota = 1400 where id = v_t;
    select e into v_out from public.tenants_with_entitlements() as e where e ->> 'id' = v_t::text;
    insert into ci_results values ('CI8.a', (v_out ->> 'photo_quota')::integer = 1400, coalesce(v_out ->> 'photo_quota', 'sin clave'));
    select e into v_out from public.tenants_with_entitlements() as e where e ->> 'id' = v_u::text;
    insert into ci_results values ('CI8.b', (v_out ->> 'photo_quota')::integer = 300, coalesce(v_out ->> 'photo_quota', 'sin clave'));
  exception when others then
    insert into ci_results values ('CI8', false, 'error: ' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from ci_results order by test_id;

rollback;
