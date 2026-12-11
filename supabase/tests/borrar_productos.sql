-- =============================================================================
-- Propósito: pruebas de la migración 20261129120000 (paso 28): delete_catalog_items borra en
--   bloque, oculta lo que ya tiene pedidos (y conserva sus fotos), no suelta fotos que otro
--   producto usa, no toca otros negocios y solo la ejecuta service_role.
-- Cómo ejecutar: node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test borrar_productos
-- Resultado esperado: todas las filas de bp_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK.
-- =============================================================================

begin;

create temporary table bp_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_t    uuid := 'f5000000-0000-4000-8000-000000000001';
  v_t2   uuid := 'f5000000-0000-4000-8000-000000000002';
  v_now  timestamptz := timezone('utc', now());
  v_out  jsonb;
  v_n    integer;
  v_err  text;
  v_act  boolean;
  v_ok   boolean;
  v_order uuid;
begin
  insert into public.tenants (id, slug, name, country_code, status, paid_until, catalog_source)
  values (v_t, 'bp-t', 'Bp t', 'EC', 'active', v_now + interval '10 days', 'panel'),
         (v_t2, 'bp-t2', 'Bp t2', 'EC', 'active', v_now + interval '10 days', 'panel');

  perform set_config('request.jwt.claim.role', 'service_role', true);

  insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, category, image_urls, active)
  values (v_t, 'A', 'A', 100, 'USD', 'Otros', array['https://x/a1.jpg','https://x/shared.jpg'], true),
         (v_t, 'B', 'B', 100, 'USD', 'Otros', array['https://x/b1.jpg'], true),
         (v_t, 'C', 'C', 100, 'USD', 'Otros', array['https://x/c1.jpg'], true),
         (v_t, 'D', 'D', 100, 'USD', 'Otros', array['https://x/shared.jpg'], true),
         (v_t2, 'A', 'A otro', 100, 'USD', 'Otros', array['https://x/a1.jpg'], true);

  -- BP1: borra los que no tienen pedidos y devuelve sus fotos sueltas.
  begin
    v_out := public.delete_catalog_items(v_t, array['B','C']);
    select count(*) into v_n from public.catalog_items where tenant_id = v_t and sku in ('B','C');
    insert into bp_results values ('BP1',
      v_n = 0
      and v_out -> 'results' @> '[{"sku":"B","status":"deleted"},{"sku":"C","status":"deleted"}]'::jsonb
      and v_out -> 'removed_image_urls' @> '["https://x/b1.jpg","https://x/c1.jpg"]'::jsonb
      and jsonb_array_length(v_out -> 'removed_image_urls') = 2,
      v_out::text);
  exception when others then
    insert into bp_results values ('BP1', false, 'error: ' || sqlerrm);
  end;

  -- BP3: una foto que usa otro producto NO sale (A y D comparten shared.jpg; se borra A).
  begin
    v_out := public.delete_catalog_items(v_t, array['A']);
    insert into bp_results values ('BP3',
      v_out -> 'removed_image_urls' = '["https://x/a1.jpg"]'::jsonb, v_out::text);
  exception when others then
    insert into bp_results values ('BP3', false, 'error: ' || sqlerrm);
  end;

  -- BP4: el mismo SKU en otro negocio no se toca.
  begin
    select count(*) into v_n from public.catalog_items where tenant_id = v_t2 and sku = 'A';
    insert into bp_results values ('BP4', v_n = 1, 'filas del otro negocio: ' || v_n);
  exception when others then
    insert into bp_results values ('BP4', false, 'error: ' || sqlerrm);
  end;

  -- BP2: con pedidos queda oculto y sus fotos NO salen.
  begin
    insert into public.orders (tenant_id, order_code, customer_wa_id, subtotal_minor, source,
      buyer_name, fulfillment_method)
    values (v_t, 'PED-BP000001', '593990000001', 100, 'web', 'Bp', 'pickup')
    returning id into v_order;
    insert into public.order_items (tenant_id, order_id, sku, qty, unit_price_minor)
    values (v_t, v_order, 'D', 1, 100);
    v_out := public.delete_catalog_items(v_t, array['D']);
    select active into v_act from public.catalog_items where tenant_id = v_t and sku = 'D';
    insert into bp_results values ('BP2',
      v_act = false
      and v_out -> 'results' = '[{"sku":"D","status":"archived"}]'::jsonb
      and v_out -> 'removed_image_urls' = '[]'::jsonb,
      v_out::text);
  exception when others then
    insert into bp_results values ('BP2', false, 'error: ' || sqlerrm);
  end;

  -- BP6: not_found para un SKU inexistente.
  begin
    v_out := public.delete_catalog_items(v_t, array['NOPE']);
    insert into bp_results values ('BP6',
      v_out -> 'results' = '[{"sku":"NOPE","status":"not_found"}]'::jsonb, v_out::text);
  exception when others then
    insert into bp_results values ('BP6', false, 'error: ' || sqlerrm);
  end;

  -- BP5: lista vacía y 201 SKU lanzan excepción.
  begin
    v_ok := false;
    begin
      perform public.delete_catalog_items(v_t, array[]::text[]);
    exception when others then
      v_ok := sqlerrm like '%empty list%';
    end;
    v_err := case when v_ok then 'vacía ok' else 'vacía no lanzó' end;
    if v_ok then
      v_ok := false;
      begin
        perform public.delete_catalog_items(v_t,
          (select array_agg('S' || g) from generate_series(1, 201) as g));
      exception when others then
        v_ok := sqlerrm like '%too many skus%';
      end;
    end if;
    insert into bp_results values ('BP5', v_ok, v_err);
  exception when others then
    insert into bp_results values ('BP5', false, 'error: ' || sqlerrm);
  end;

  -- BP7: solo service_role.
  begin
    insert into bp_results values ('BP7',
      not has_function_privilege('anon', 'public.delete_catalog_items(uuid, text[])', 'execute')
        and not has_function_privilege('authenticated', 'public.delete_catalog_items(uuid, text[])', 'execute')
        and has_function_privilege('service_role', 'public.delete_catalog_items(uuid, text[])', 'execute'),
      'permisos');
  exception when others then
    insert into bp_results values ('BP7', false, 'error: ' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from bp_results order by test_id;

rollback;
