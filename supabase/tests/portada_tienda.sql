-- =============================================================================
-- Propósito: pruebas de la clave portada_url en public.panel_store_settings(): la foto de
-- portada propia que la dueña sube en Ajustes. La lee el build de la tienda (anon).
-- Cómo ejecutar: node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test portada_tienda
-- Resultado esperado: todas las filas de pt_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: no persiste nada. Sin claves ni contraseñas.
-- =============================================================================

begin;

create temporary table pt_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_c uuid := 'f4000000-0000-4000-8000-000000000001';
  v_n uuid := 'f4000000-0000-4000-8000-000000000002';
  v_out jsonb;
begin
  insert into public.tenants (id, slug, name, country_code, status, branding, catalog_source)
  values (v_c, 'pt-con', 'Con portada', 'EC', 'active', '{}', 'panel'),
         (v_n, 'pt-sin', 'Sin portada', 'EC', 'active', '{}', 'panel');

  update public.tenants
     set store_settings = '{"nombre_negocio":"Aurora","portada_url":"https://x.supabase.co/storage/v1/object/public/catalog-photos/f4000000-0000-4000-8000-000000000001/a.webp"}'
   where id = v_c;
  update public.tenants set store_settings = '{"nombre_negocio":"Sol"}' where id = v_n;

  -- PT1: con la clave pública sale la portada guardada.
  begin
    perform set_config('request.jwt.claim.role', 'anon', true);
    v_out := public.panel_store_settings(v_c);
    insert into pt_results values ('PT1',
      (v_out ->> 'portada_url') like '%/catalog-photos/f4000000-0000-4000-8000-000000000001/a.webp',
      coalesce(v_out::text, 'null'));
  exception when others then insert into pt_results values ('PT1', false, 'error: ' || sqlerrm);
  end;

  -- PT2: sin portada propia la clave no sale (la tienda usa la de muestra).
  begin
    v_out := public.panel_store_settings(v_n);
    insert into pt_results values ('PT2', not (v_out ? 'portada_url'), coalesce(v_out::text, 'null'));
  exception when others then insert into pt_results values ('PT2', false, 'error: ' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from pt_results order by test_id;

rollback;
