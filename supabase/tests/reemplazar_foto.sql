-- =============================================================================
-- Propósito: pruebas de la migración 20261129150000 (paso 41, fotos en R2):
--   replace_catalog_photo(p_tenant, p_old, p_new) cambia una URL de foto por otra en los productos
--   del negocio (image_urls, clave de image_colors) y en la portada de la tienda; atómica,
--   idempotente, solo service_role y sin tocar otros negocios.
-- Cómo ejecutar: node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test reemplazar_foto
-- Resultado esperado: todas las filas de rf_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: crea negocios efímeros y los deshace al final.
-- =============================================================================

begin;

create temporary table rf_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_t    uuid := 'fa000000-0000-4000-8000-000000000001';
  v_u    uuid := 'fa000000-0000-4000-8000-000000000002';
  v_old  text := 'https://x.supabase.co/storage/v1/object/public/catalog-photos/t/a.jpg';
  v_old2 text := 'https://x.supabase.co/storage/v1/object/public/catalog-photos/t/b.jpg';
  v_new  text := 'https://media.mimbri.com/rf-t/1-800.webp';
  v_n    integer;
  v_item public.catalog_items;
  v_other public.catalog_items;
  v_set  jsonb;
  v_err  text;
begin
  insert into public.tenants (id, slug, name, country_code, status, catalog_source, store_settings)
  values (v_t, 'rf-t', 'Rf t', 'EC', 'active', 'panel', jsonb_build_object('portada_url', v_old)),
         (v_u, 'rf-u', 'Rf u', 'EC', 'active', 'panel', '{}'::jsonb);

  insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, category, options, image_urls, image_colors, active)
  values (v_t, 'A', 'A', 100, 'USD', 'Otros', '{"Colores":["Negro","Azul"]}'::jsonb,
          array[v_old2, v_old], jsonb_build_object(v_old, 'Negro', v_old2, 'Azul'), true),
         (v_t, 'B', 'B', 100, 'USD', 'Otros', '{}'::jsonb, array[v_old], '{}'::jsonb, true),
         (v_u, 'A', 'A otro', 100, 'USD', 'Otros', '{}'::jsonb, array[v_old], '{}'::jsonb, true);

  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- RF1: reemplaza en image_urls (conservando el orden) y en la clave de image_colors.
  begin
    v_n := public.replace_catalog_photo(v_t, v_old, v_new);
    select * into v_item from public.catalog_items where tenant_id = v_t and sku = 'A';
    insert into rf_results values ('RF1.a', v_n = 2, format('cambió %s productos', v_n));
    insert into rf_results values ('RF1.b', v_item.image_urls = array[v_old2, v_new],
      format('image_urls = %s', v_item.image_urls));
    insert into rf_results values ('RF1.c',
      v_item.image_colors = jsonb_build_object(v_new, 'Negro', v_old2, 'Azul'),
      format('image_colors = %s', v_item.image_colors));
  exception when others then
    insert into rf_results values ('RF1', false, 'error: ' || sqlerrm);
  end;

  -- RF2: la portada (image_url) sigue siendo la primera foto.
  begin
    select * into v_item from public.catalog_items where tenant_id = v_t and sku = 'B';
    insert into rf_results values ('RF2', v_item.image_url = v_new and v_item.image_urls = array[v_new],
      format('image_url = %s', v_item.image_url));
  exception when others then
    insert into rf_results values ('RF2', false, 'error: ' || sqlerrm);
  end;

  -- RF3: cambia store_settings.portada_url cuando coincide (y solo entonces).
  begin
    select store_settings into v_set from public.tenants where id = v_t;
    insert into rf_results values ('RF3.a', v_set ->> 'portada_url' = v_new, format('portada = %s', v_set ->> 'portada_url'));
    perform public.replace_catalog_photo(v_t, v_old2, v_old2 || '?x');
    select store_settings into v_set from public.tenants where id = v_t;
    insert into rf_results values ('RF3.b', v_set ->> 'portada_url' = v_new, 'una portada distinta no se toca');
  exception when others then
    insert into rf_results values ('RF3', false, 'error: ' || sqlerrm);
  end;

  -- RF4: idempotente (repetirla devuelve 0).
  begin
    v_n := public.replace_catalog_photo(v_t, v_old, v_new);
    insert into rf_results values ('RF4', v_n = 0, format('segunda vez = %s', v_n));
  exception when others then
    insert into rf_results values ('RF4', false, 'error: ' || sqlerrm);
  end;

  -- RF5: no toca otro negocio.
  begin
    select * into v_other from public.catalog_items where tenant_id = v_u and sku = 'A';
    insert into rf_results values ('RF5', v_other.image_urls = array[v_old], 'el otro negocio sigue igual');
  exception when others then
    insert into rf_results values ('RF5', false, 'error: ' || sqlerrm);
  end;

  -- RF6: solo service_role.
  begin
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    begin
      perform public.replace_catalog_photo(v_t, v_new, v_old);
      v_err := 'aceptó a authenticated';
    exception when others then v_err := sqlerrm; end;
    perform set_config('request.jwt.claim.role', 'service_role', true);
    insert into rf_results values ('RF6.a', v_err = 'replace_catalog_photo: only service_role may execute', v_err);
    insert into rf_results values ('RF6.b',
      not has_function_privilege('anon', 'public.replace_catalog_photo(uuid,text,text)', 'execute')
        and not has_function_privilege('authenticated', 'public.replace_catalog_photo(uuid,text,text)', 'execute')
        and has_function_privilege('service_role', 'public.replace_catalog_photo(uuid,text,text)', 'execute'),
      'permisos de la función');
  exception when others then
    perform set_config('request.jwt.claim.role', 'service_role', true);
    insert into rf_results values ('RF6', false, 'error: ' || sqlerrm);
  end;

  -- RF7: rechaza valores vacíos o iguales.
  begin
    begin
      perform public.replace_catalog_photo(v_t, v_new, v_new);
      v_err := 'aceptó iguales';
    exception when others then v_err := sqlerrm; end;
    insert into rf_results values ('RF7', v_err = 'replace_catalog_photo: invalid urls', v_err);
  exception when others then
    insert into rf_results values ('RF7', false, 'error: ' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from rf_results order by test_id;

rollback;
