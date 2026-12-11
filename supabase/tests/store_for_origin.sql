-- =============================================================================
-- Propósito: pruebas de public.store_for_origin() (servicio de pedidos único, ADR-022): dada la
-- web desde la que llega una petición (el Origin), devuelve la tienda a la que pertenece con su
-- nombre, moneda y chat de Telegram.
-- Cómo ejecutar: SQL Editor del proyecto de desarrollo, node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test store_for_origin
-- Resultado esperado: todas las filas de so_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: no persiste nada. Sin claves ni contraseñas.
-- =============================================================================

begin;

create temporary table so_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_a uuid := 'e2000000-0000-4000-8000-000000000001';
  v_b uuid := 'e2000000-0000-4000-8000-000000000002';
  v_c uuid := 'e2000000-0000-4000-8000-000000000003';
  v_cnt bigint;
  v_row record;
begin
  insert into public.tenants (id, slug, name, country_code, status, branding)
  values (v_a, 'so-a', 'Tienda A', 'EC', 'active', '{}'),
         (v_b, 'so-b', 'Tienda B', 'EC', 'active', '{}'),
         (v_c, 'so-c', 'Tienda C', 'EC', 'paused', '{}');

  perform set_config('request.jwt.claim.role', 'service_role', true);

  perform public.set_tenant_integration(v_a, 'site', 'https://a.pages.dev');
  perform public.set_tenant_integration(v_a, 'telegram', '-1001234567890');
  perform public.set_tenant_integration(v_b, 'site', 'https://b.pages.dev');
  perform public.set_tenant_integration(v_c, 'site', 'https://c.pages.dev');

  -- SO1: la web de un negocio con web y Telegram devuelve una fila con todos sus datos.
  begin
    select count(*) into v_cnt from public.store_for_origin('https://a.pages.dev');
    select * into v_row from public.store_for_origin('https://a.pages.dev');
    insert into so_results values ('SO1',
      v_cnt = 1
        and v_row.tenant_id = v_a
        and v_row.name = 'Tienda A'
        and v_row.currency = 'USD'
        and v_row.telegram_chat_id = '-1001234567890'
        and v_row.site_url = 'https://a.pages.dev',
      format('filas=%s fila=%s', v_cnt, to_jsonb(v_row)));
  exception when others then insert into so_results values ('SO1', false, 'error: ' || sqlerrm);
  end;

  -- SO2: una web que no es de ningún negocio no devuelve nada.
  begin
    select count(*) into v_cnt from public.store_for_origin('https://desconocida.pages.dev');
    insert into so_results values ('SO2', v_cnt = 0, format('filas=%s (esp 0)', v_cnt));
  exception when others then insert into so_results values ('SO2', false, 'error: ' || sqlerrm);
  end;

  -- SO3: un negocio con solo web sale con el chat nulo (el servicio decide qué hacer).
  begin
    select * into v_row from public.store_for_origin('https://b.pages.dev');
    insert into so_results values ('SO3',
      v_row.tenant_id = v_b and v_row.telegram_chat_id is null,
      format('fila=%s', to_jsonb(v_row)));
  exception when others then insert into so_results values ('SO3', false, 'error: ' || sqlerrm);
  end;

  -- SO4: no filtra por estado: un negocio pausado sigue saliendo (create_order ya lo rechaza).
  begin
    select * into v_row from public.store_for_origin('https://c.pages.dev');
    insert into so_results values ('SO4',
      v_row.tenant_id = v_c and v_row.site_url = 'https://c.pages.dev',
      format('fila=%s', to_jsonb(v_row)));
  exception when others then insert into so_results values ('SO4', false, 'error: ' || sqlerrm);
  end;

  -- SO6: la fila ya no trae sheet_id ni catalog_source (B10, M8).
  begin
    insert into so_results values ('SO6',
      (select not (to_jsonb(r) ? 'sheet_id') and not (to_jsonb(r) ? 'catalog_source')
         from public.store_for_origin('https://a.pages.dev') as r),
      'sin columnas de Sheet');
  exception when others then insert into so_results values ('SO6', false, 'error: ' || sqlerrm);
  end;

  -- SO5: solo service_role (ni anon ni authenticated pueden ejecutarla).
  perform set_config('request.jwt.claim.role', '', true);
  begin
    perform * from public.store_for_origin('https://a.pages.dev');
    insert into so_results values ('SO5', false, 'ejecutó sin ser service_role');
  exception when others then
    insert into so_results values ('SO5',
      sqlerrm = 'store_for_origin: only service_role may execute'
        and not has_function_privilege('anon', 'public.store_for_origin(text)', 'execute')
        and not has_function_privilege('authenticated', 'public.store_for_origin(text)', 'execute')
        and has_function_privilege('service_role', 'public.store_for_origin(text)', 'execute'),
      'error=' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from so_results order by test_id;

rollback;
