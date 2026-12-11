-- =============================================================================
-- Propósito: pruebas de la migración 20261130130000 (tope diario de subidas de fotos).
-- Cómo ejecutar: node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test tope_diario_subidas_fotos
-- Resultado esperado: todas las filas de tf_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: crea negocios efímeros y los deshace al final.
-- =============================================================================

begin;

create temporary table tf_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_t  uuid := 'fa000000-0000-4000-8000-000000000001';
  v_u  uuid := 'fa000000-0000-4000-8000-000000000002';
  v_ok boolean;
  v_n  integer;
begin
  insert into public.tenants (id, slug, name, country_code, status, catalog_source)
  values (v_t, 'tf-t', 'Tf t', 'EC', 'active', 'panel'),
         (v_u, 'tf-u', 'Tf u', 'EC', 'active', 'panel');

  -- TF1: permisos.
  begin
    v_ok := not has_function_privilege('anon', 'public.claim_photo_upload(uuid, integer)', 'execute')
      and not has_function_privilege('authenticated', 'public.claim_photo_upload(uuid, integer)', 'execute')
      and has_function_privilege('service_role', 'public.claim_photo_upload(uuid, integer)', 'execute')
      and not has_table_privilege('anon', 'public.photo_upload_days', 'select')
      and not has_table_privilege('authenticated', 'public.photo_upload_days', 'select');
    perform set_config('request.jwt.claim.role', 'authenticated', true);
    begin
      perform public.claim_photo_upload(v_t, 3);
      v_ok := false;
    exception when others then
      v_ok := v_ok and sqlerrm = 'claim_photo_upload: only service_role may execute';
    end;
    insert into tf_results values ('TF1', v_ok, 'solo service_role');
  end;

  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- TF2: deja pasar hasta el tope y corta la siguiente.
  begin
    v_ok := public.claim_photo_upload(v_t, 3)
      and public.claim_photo_upload(v_t, 3)
      and public.claim_photo_upload(v_t, 3)
      and not public.claim_photo_upload(v_t, 3);
    select requested into v_n from public.photo_upload_days where tenant_id = v_t;
    insert into tf_results values ('TF2', v_ok and v_n = 3, format('contador = %s', v_n));
  exception when others then
    insert into tf_results values ('TF2', false, 'error: ' || sqlerrm);
  end;

  -- TF3: el tope de un negocio no afecta a otro.
  begin
    insert into tf_results values ('TF3', public.claim_photo_upload(v_u, 3), 'otro negocio sigue libre');
  exception when others then
    insert into tf_results values ('TF3', false, 'error: ' || sqlerrm);
  end;

  -- TF4: un día nuevo empieza de cero y lo viejo (más de 7 días) se borra.
  begin
    update public.photo_upload_days set day = day - 1 where tenant_id = v_t;
    insert into public.photo_upload_days (tenant_id, day, requested)
    values (v_t, (timezone('utc', now()))::date - 30, 99);
    v_ok := public.claim_photo_upload(v_t, 3);
    select count(*) into v_n from public.photo_upload_days where tenant_id = v_t and day < (timezone('utc', now()))::date - 7;
    insert into tf_results values ('TF4', v_ok and v_n = 0, format('viejas = %s', v_n));
  exception when others then
    insert into tf_results values ('TF4', false, 'error: ' || sqlerrm);
  end;

  -- TF5: valores inválidos.
  begin
    v_ok := false;
    begin
      perform public.claim_photo_upload(v_t, 0);
    exception when others then
      v_ok := sqlerrm = 'claim_photo_upload: tenant and a positive max are required';
    end;
    insert into tf_results values ('TF5', v_ok, 'max inválido');
  end;
end;
$$;

select test_id, passed, detail from tf_results order by test_id;

rollback;
