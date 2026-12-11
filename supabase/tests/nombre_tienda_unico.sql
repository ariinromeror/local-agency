-- =============================================================================
-- Propósito: pruebas de que public.panel_store_settings() saca nombre_negocio de tenants.name
-- (única fuente del nombre de la tienda; se edita solo desde el CRM) y no de store_settings.
-- Cómo ejecutar: node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test nombre_tienda_unico
-- Resultado esperado: todas las filas de nt_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: no persiste nada. Sin claves ni contraseñas.
-- =============================================================================

begin;

create temporary table nt_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_a uuid := 'f5000000-0000-4000-8000-000000000001';
  v_b uuid := 'f5000000-0000-4000-8000-000000000002';
  v_out jsonb;
begin
  insert into public.tenants (id, slug, name, country_code, status, branding, catalog_source)
  values (v_a, 'nt-cafe', 'Café «Doña Ana» & Cía', 'EC', 'active', '{}', 'panel'),
         (v_b, 'nt-vacio', 'Tienda sin ajustes', 'EC', 'active', '{}', 'panel');

  update public.tenants
     set store_settings = '{"nombre_negocio":"Viejo","horarios":"9-18"}'
   where id = v_a;
  update public.tenants set store_settings = '{}' where id = v_b;

  -- NT1: con la clave pública el nombre sale de tenants.name, no del jsonb viejo.
  begin
    perform set_config('request.jwt.claim.role', 'anon', true);
    v_out := public.panel_store_settings(v_a);
    insert into nt_results values ('NT1',
      (v_out ->> 'nombre_negocio') = 'Café «Doña Ana» & Cía', coalesce(v_out::text, 'null'));
  exception when others then insert into nt_results values ('NT1', false, 'error: ' || sqlerrm);
  end;

  -- NT2: las demás claves siguen saliendo igual.
  begin
    insert into nt_results values ('NT2', (v_out ->> 'horarios') = '9-18', coalesce(v_out::text, 'null'));
  exception when others then insert into nt_results values ('NT2', false, 'error: ' || sqlerrm);
  end;

  -- NT3: sin ajustes guardados el nombre nunca falta: es el name del negocio.
  begin
    v_out := public.panel_store_settings(v_b);
    insert into nt_results values ('NT3', (v_out ->> 'nombre_negocio') = 'Tienda sin ajustes', coalesce(v_out::text, 'null'));
  exception when others then insert into nt_results values ('NT3', false, 'error: ' || sqlerrm);
  end;

  -- NT4: comillas, comillas angulares, tildes y & salen idénticas (sin escapar ni recortar).
  begin
    v_out := public.panel_store_settings(v_a);
    insert into nt_results values ('NT4',
      (v_out ->> 'nombre_negocio') = (select name from public.tenants where id = v_a)
      and (v_out ->> 'nombre_negocio') like '%«Doña Ana» & Cía', coalesce(v_out::text, 'null'));
  exception when others then insert into nt_results values ('NT4', false, 'error: ' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from nt_results order by test_id;

rollback;
