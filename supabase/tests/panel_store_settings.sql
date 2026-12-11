-- =============================================================================
-- Propósito: pruebas de tenants.store_settings y public.panel_store_settings(): los datos de la
-- tienda (nombre, lema, horario, dirección, WhatsApp) que el dueño edita en el panel. La
-- función la lee el build de la tienda con la clave pública (anon): solo devuelve esas seis
-- claves y solo de un negocio con catalog_source = 'panel'.
-- Cómo ejecutar: node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test panel_store_settings
-- Resultado esperado: todas las filas de pss_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: no persiste nada. Sin claves ni contraseñas.
-- =============================================================================

begin;

create temporary table pss_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_p uuid := 'f3000000-0000-4000-8000-000000000001';
  v_s uuid := 'f3000000-0000-4000-8000-000000000002';
  v_e uuid := 'f3000000-0000-4000-8000-000000000003';
  v_out jsonb;
begin
  insert into public.tenants (id, slug, name, country_code, status, branding, catalog_source)
  values (v_p, 'pss-panel', 'Tienda panel', 'EC', 'active', '{}', 'panel'),
         (v_s, 'pss-otra', 'Otra tienda', 'EC', 'active', '{}', 'panel'),
         (v_e, 'pss-vacia', 'Tienda vacía', 'EC', 'active', '{}', 'panel');

  update public.tenants
     set store_settings = '{"nombre_negocio":"Aurora","mensaje_bienvenida":"Hola","horarios":"Lun-Vie: 9-18","direccion":"Calle 1","whatsapp":"593999","texto_pago":"Efectivo","secreto":"no"}'
   where id = v_p;

  -- PSS1: por defecto un negocio nuevo tiene los ajustes vacíos ({}).
  begin
    insert into pss_results values ('PSS1',
      (select store_settings = '{}'::jsonb from public.tenants where id = v_e),
      'valor por defecto');
  exception when others then insert into pss_results values ('PSS1', false, 'error: ' || sqlerrm);
  end;

  -- PSS2: con la clave pública salen solo las seis claves de la tienda (ni "secreto"); el nombre es el de tenants.name.
  begin
    perform set_config('request.jwt.claim.role', 'anon', true);
    v_out := public.panel_store_settings(v_p);
    insert into pss_results values ('PSS2',
      v_out = '{"nombre_negocio":"Tienda panel","mensaje_bienvenida":"Hola","horarios":"Lun-Vie: 9-18","direccion":"Calle 1","whatsapp":"593999","texto_pago":"Efectivo"}'::jsonb,
      coalesce(v_out::text, 'null'));
  exception when others then insert into pss_results values ('PSS2', false, 'error: ' || sqlerrm);
  end;

  -- PSS3: un negocio del panel sin ajustes guardados trae solo su nombre (tenants.name), sin textos.
  begin
    v_out := public.panel_store_settings(v_s);
    insert into pss_results values ('PSS3', v_out = '{"nombre_negocio":"Otra tienda"}'::jsonb, coalesce(v_out::text, 'null'));
  exception when others then insert into pss_results values ('PSS3', false, 'error: ' || sqlerrm);
  end;

  -- PSS4: un id que no existe devuelve null sin fallar.
  begin
    v_out := public.panel_store_settings('f3000000-0000-4000-8000-0000000000ff');
    insert into pss_results values ('PSS4', v_out is null, coalesce(v_out::text, 'null'));
  exception when others then insert into pss_results values ('PSS4', false, 'error: ' || sqlerrm);
  end;

  -- PSS5: anon y service_role pueden ejecutarla.
  begin
    insert into pss_results values ('PSS5',
      has_function_privilege('anon', 'public.panel_store_settings(uuid)', 'execute')
        and has_function_privilege('service_role', 'public.panel_store_settings(uuid)', 'execute'),
      'permisos de ejecución');
  exception when others then insert into pss_results values ('PSS5', false, 'error: ' || sqlerrm);
  end;

  -- PSS6: «Cómo pagar» (texto_pago) sale con la clave pública solo en un negocio 'panel'
  -- que lo tiene; un negocio sin él no la trae.
  begin
    perform set_config('request.jwt.claim.role', 'anon', true);
    insert into pss_results values ('PSS6',
      (public.panel_store_settings(v_p) ->> 'texto_pago') = 'Efectivo'
        and not (coalesce(public.panel_store_settings(v_e), '{}'::jsonb) ? 'texto_pago')
        and not (coalesce(public.panel_store_settings(v_s), '{}'::jsonb) ? 'texto_pago'),
      coalesce(public.panel_store_settings(v_p)::text, 'null'));
  exception when others then insert into pss_results values ('PSS6', false, 'error: ' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from pss_results order by test_id;

rollback;
