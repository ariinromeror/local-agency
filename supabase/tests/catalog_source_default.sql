-- =============================================================================
-- Propósito: pruebas de la migración 20261119120000 (B4, M3): el valor por defecto de
--   tenants.catalog_source pasa a 'panel' (los negocios nuevos nacen en modo panel). Desde B10 (M8)
--   'sheet' ya no es un valor permitido: lo cubre quitar_sheet.sql.
-- Cómo ejecutar: SQL Editor del proyecto de desarrollo, node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test catalog_source_default
-- Resultado esperado: todas las filas de cd_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: crea negocios efímeros y los deshace al final.
-- =============================================================================

begin;

create temporary table cd_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_now   timestamptz := timezone('utc', now());
  v_new   uuid := 'f5000000-0000-4000-8000-000000000001';
  v_sheet uuid := 'f5000000-0000-4000-8000-000000000002';
  v_src   text;
begin
  -- CD1: un negocio insertado SIN catalog_source nace en 'panel'.
  begin
    insert into public.tenants (id, slug, name, country_code, status, paid_until)
    values (v_new, 'cd-nuevo', 'Cd nuevo', 'EC', 'active', v_now + interval '10 days');
    select catalog_source into v_src from public.tenants where id = v_new;
    insert into cd_results values ('CD1', v_src = 'panel', format('catalog_source=%s', v_src));
  exception when others then
    insert into cd_results values ('CD1', false, 'error: ' || sqlerrm);
  end;

  -- CD2: 'panel' explícito se conserva.
  begin
    insert into public.tenants (id, slug, name, country_code, status, paid_until, catalog_source)
    values (v_sheet, 'cd-explicito', 'Cd explícito', 'EC', 'active', v_now + interval '10 days', 'panel');
    select catalog_source into v_src from public.tenants where id = v_sheet;
    insert into cd_results values ('CD2', v_src = 'panel', format('catalog_source=%s', v_src));
  exception when others then
    insert into cd_results values ('CD2', false, 'error: ' || sqlerrm);
  end;

  -- CD3: un valor ajeno sigue rechazado por el check.
  begin
    update public.tenants set catalog_source = 'otro' where id = v_new;
    insert into cd_results values ('CD3', false, 'aceptó catalog_source = otro');
  exception when check_violation then
    insert into cd_results values ('CD3', true, 'otro rechazado');
  when others then
    insert into cd_results values ('CD3', false, 'error: ' || sqlerrm);
  end;

  -- CD4: el valor por defecto de la columna es 'panel'.
  begin
    select column_default into v_src from information_schema.columns
    where table_schema = 'public' and table_name = 'tenants' and column_name = 'catalog_source';
    insert into cd_results values ('CD4', v_src like '%panel%', format('default=%s', v_src));
  exception when others then
    insert into cd_results values ('CD4', false, 'error: ' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from cd_results order by test_id;

rollback;
