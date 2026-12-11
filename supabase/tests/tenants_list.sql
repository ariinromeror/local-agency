-- =============================================================================
-- Propósito: pruebas de public.tenants_with_entitlements() (T19 / auditoría AR-05).
-- Cómo ejecutar: SQL Editor del proyecto de desarrollo, o
--   node --env-file=.env.local ops/apply-migrations.mjs --test tenants_list
-- Resultado esperado: todas las filas de l_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: no persiste nada. Sin claves ni contraseñas.
-- =============================================================================

begin;

create temporary table l_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_ok     uuid := 'b1000000-0000-4000-8000-000000000001';
  v_grace  uuid := 'b1000000-0000-4000-8000-000000000002'; -- vencido hace 4 días (dentro de la gracia)
  v_past   uuid := 'b1000000-0000-4000-8000-000000000003'; -- vencido hace 6 días (fuera de la gracia)
  v_paused uuid := 'b1000000-0000-4000-8000-000000000004';
  v_now    timestamptz := timezone('utc', now());
  v_all    jsonb;
  v_cnt    bigint;
  v_tot    bigint;
  v_el     jsonb;
  v_bad    text;
begin
  insert into public.tenants (id, slug, name, country_code, status, paid_until, branding)
  values
    (v_ok,     'lst-a-ok',     'Lst ok',     'EC', 'active', v_now + interval '10 days', '{"site_url":"https://a.pages.dev"}'),
    (v_grace,  'lst-b-grace',  'Lst grace',  'CO', 'active', v_now - interval '4 days',  '{}'),
    (v_past,   'lst-c-past',   'Lst past',   'EC', 'active', v_now - interval '6 days',  '{}'),
    (v_paused, 'lst-d-paused', 'Lst paused', 'EC', 'paused', v_now + interval '10 days', '{}');

  perform set_config('request.jwt.claim.role', 'service_role', true);

  select coalesce(jsonb_agg(x), '[]'::jsonb) into v_all from public.tenants_with_entitlements() as x;
  select count(*) into v_tot from public.tenants;

  -- L1: una fila por negocio.
  insert into l_results values ('L1', jsonb_array_length(v_all) = v_tot,
    format('filas=%s negocios=%s', jsonb_array_length(v_all), v_tot));

  -- L2: el entitlements de cada fila es EXACTAMENTE el de tenant_entitlements(id).
  select string_agg(t.slug, ',') into v_bad
  from public.tenants t
  cross join lateral (select e from jsonb_array_elements(v_all) e where e ->> 'id' = t.id::text) q
  where q.e -> 'entitlements' is distinct from public.tenant_entitlements(t.id);
  insert into l_results values ('L2', v_bad is null, format('negocios con entitlements distinto: %s', coalesce(v_bad, 'ninguno')));

  -- L3: el negocio vencido hace 6 días queda pausado; el de hace 4 sigue activo (gracia).
  select e into v_el from jsonb_array_elements(v_all) e where e ->> 'id' = v_past::text;
  select count(*) into v_cnt from jsonb_array_elements(v_all) e
    where e ->> 'id' = v_grace::text
      and e #>> '{entitlements,effective_status}' = 'active'
      and (e #>> '{entitlements,messaging_enabled}')::boolean;
  insert into l_results values ('L3',
    v_el #>> '{entitlements,effective_status}' = 'paused'
      and not (v_el #>> '{entitlements,messaging_enabled}')::boolean and v_cnt = 1,
    format('vencido 6d=%s, vencido 4d activo=%s', v_el #>> '{entitlements,effective_status}', v_cnt = 1));

  -- L4: trae las columnas que usa el CRM, con sus valores.
  select e into v_el from jsonb_array_elements(v_all) e where e ->> 'id' = v_ok::text;
  insert into l_results values ('L4',
    v_el ->> 'slug' = 'lst-a-ok' and v_el ->> 'name' = 'Lst ok' and v_el ->> 'country_code' = 'EC'
      and v_el ->> 'status' = 'active' and v_el ->> 'order_channel' = 'telegram_ops'
      and v_el ->> 'fulfillment_methods' = 'both' and (v_el ->> 'trial_days')::int = 14
      and v_el ? 'paid_until' and v_el ? 'plan_days'
      and v_el -> 'branding' ->> 'site_url' = 'https://a.pages.dev',
    format('slug=%s país=%s canal=%s trial=%s', v_el ->> 'slug', v_el ->> 'country_code', v_el ->> 'order_channel', v_el ->> 'trial_days'));

  -- L5: ordenado por slug (como el listado anterior).
  select string_agg(e ->> 'slug', ',' order by ord) into v_bad
  from jsonb_array_elements(v_all) with ordinality as t(e, ord);
  insert into l_results values ('L5',
    v_bad = (select string_agg(slug, ',' order by slug) from public.tenants),
    'orden por slug');

  -- L6: solo service_role.
  perform set_config('request.jwt.claim.role', '', true);
  begin
    perform * from public.tenants_with_entitlements();
    insert into l_results values ('L6', false, 'ejecutó sin ser service_role');
  exception when others then
    insert into l_results values ('L6',
      sqlerrm = 'tenants_with_entitlements: only service_role may execute'
        and not has_function_privilege('anon', 'public.tenants_with_entitlements()', 'execute')
        and not has_function_privilege('authenticated', 'public.tenants_with_entitlements()', 'execute')
        and has_function_privilege('service_role', 'public.tenants_with_entitlements()', 'execute'),
      'error=' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from l_results order by test_id;

rollback;
