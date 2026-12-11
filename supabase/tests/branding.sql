-- =============================================================================
-- Propósito: pruebas de public.tenant_branding_merge() (T16 / auditoría V-10).
-- Cómo ejecutar: SQL Editor del proyecto de desarrollo, o
--   node --env-file=.env.local ops/apply-migrations.mjs --test branding
-- Resultado esperado: todas las filas de g_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: no persiste nada. Sin claves ni contraseñas.
-- =============================================================================

begin;

create temporary table g_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_t uuid := 'f0000000-0000-4000-8000-000000000001';
  v_null uuid := 'f0000000-0000-4000-8000-000000000002';
  v_res jsonb;
  v_b jsonb;
  v_before timestamptz;
  v_after timestamptz;
begin
  insert into public.tenants (id, slug, name, country_code, status, branding, updated_at)
  values
    (v_t, 'brand-a', 'Brand A', 'EC', 'active',
      '{"template_id":"panaderia","theme_id":"calido","provisioning":{"steps":[{"id":"a","status":"done"}]}}',
      timezone('utc', now()) - interval '1 day'),
    (v_null, 'brand-empty', 'Brand empty', 'EC', 'active', '{}', timezone('utc', now()));

  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- G1: añade una clave y conserva todas las demás (también el checklist anidado).
  begin
    v_res := public.tenant_branding_merge(v_t, '{"site_url":"https://a.pages.dev"}', '{}');
    select branding into v_b from public.tenants where id = v_t;
    insert into g_results values ('G1',
      v_b ->> 'site_url' = 'https://a.pages.dev' and v_b ->> 'template_id' = 'panaderia'
        and v_b ->> 'theme_id' = 'calido' and v_b #>> '{provisioning,steps,0,status}' = 'done',
      format('branding=%s', v_b));
  exception when others then insert into g_results values ('G1', false, 'error: ' || sqlerrm);
  end;

  -- G2: dos escrituras sobre claves distintas (site_url y provisioning) conservan AMBAS.
  begin
    perform public.tenant_branding_merge(v_t, '{"sheet_id":"SHEET-1"}', '{}');
    perform public.tenant_branding_merge(v_t, '{"provisioning":{"steps":[{"id":"b","status":"manual"}]}}', '{}');
    select branding into v_b from public.tenants where id = v_t;
    insert into g_results values ('G2',
      v_b ->> 'site_url' = 'https://a.pages.dev' and v_b ->> 'sheet_id' = 'SHEET-1'
        and v_b #>> '{provisioning,steps,0,id}' = 'b',
      format('site_url=%s sheet_id=%s paso=%s', v_b ->> 'site_url', v_b ->> 'sheet_id', v_b #>> '{provisioning,steps,0,id}'));
  exception when others then insert into g_results values ('G2', false, 'error: ' || sqlerrm);
  end;

  -- G3: quita claves con p_remove y no toca el resto.
  begin
    perform public.tenant_branding_merge(v_t, '{}', array['site_url', 'sheet_id']);
    select branding into v_b from public.tenants where id = v_t;
    insert into g_results values ('G3',
      not (v_b ? 'site_url') and not (v_b ? 'sheet_id') and v_b ->> 'template_id' = 'panaderia',
      format('branding=%s', v_b));
  exception when others then insert into g_results values ('G3', false, 'error: ' || sqlerrm);
  end;

  -- G4: devuelve el branding resultante.
  begin
    v_res := public.tenant_branding_merge(v_t, '{"theme_id":"fresco"}', '{}');
    insert into g_results values ('G4', v_res ->> 'theme_id' = 'fresco' and v_res ->> 'template_id' = 'panaderia',
      format('devuelto=%s', v_res));
  exception when others then insert into g_results values ('G4', false, 'error: ' || sqlerrm);
  end;

  -- G5: actualiza updated_at del negocio.
  begin
    -- now() no avanza dentro de la transacción: se fija una fecha antigua antes de llamar.
    update public.tenants set updated_at = timezone('utc', now()) - interval '1 day' where id = v_t;
    select updated_at into v_before from public.tenants where id = v_t;
    perform public.tenant_branding_merge(v_t, '{"theme_id":"otro"}', '{}');
    select updated_at into v_after from public.tenants where id = v_t;
    insert into g_results values ('G5', v_after > v_before, format('antes=%s después=%s', v_before, v_after));
  exception when others then insert into g_results values ('G5', false, 'error: ' || sqlerrm);
  end;

  -- G6: un branding vacío ({}) recibe el parche.
  begin
    v_res := public.tenant_branding_merge(v_null, '{"site_url":"https://n.pages.dev"}', '{}');
    insert into g_results values ('G6', v_res = '{"site_url":"https://n.pages.dev"}'::jsonb, format('devuelto=%s', v_res));
  exception when others then insert into g_results values ('G6', false, 'error: ' || sqlerrm);
  end;

  -- G7: negocio inexistente → tenant_not_found.
  begin
    perform public.tenant_branding_merge('f0000000-0000-4000-8000-0000000000ff', '{"a":1}', '{}');
    insert into g_results values ('G7', false, 'aceptó un negocio inexistente');
  exception when others then
    insert into g_results values ('G7', sqlerrm = 'tenant_not_found', 'error=' || sqlerrm);
  end;

  -- G8: el parche debe ser un objeto.
  begin
    perform public.tenant_branding_merge(v_t, '[1,2]', '{}');
    insert into g_results values ('G8', false, 'aceptó un parche que no es objeto');
  exception when others then
    insert into g_results values ('G8', sqlerrm like 'tenant_branding_merge:%', 'error=' || sqlerrm);
  end;

  -- G9: solo service_role (ni con el claim vacío ni los roles de la API).
  perform set_config('request.jwt.claim.role', '', true);
  begin
    perform public.tenant_branding_merge(v_t, '{"x":1}', '{}');
    insert into g_results values ('G9', false, 'ejecutó sin ser service_role');
  exception when others then
    insert into g_results values ('G9',
      sqlerrm = 'tenant_branding_merge: only service_role may execute'
        and not has_function_privilege('anon', 'public.tenant_branding_merge(uuid,jsonb,text[])', 'execute')
        and not has_function_privilege('authenticated', 'public.tenant_branding_merge(uuid,jsonb,text[])', 'execute')
        and has_function_privilege('service_role', 'public.tenant_branding_merge(uuid,jsonb,text[])', 'execute'),
      'error=' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from g_results order by test_id;

rollback;
