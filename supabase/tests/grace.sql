-- =============================================================================
-- Propósito: los días de gracia de cobro salen de UNA sola función (T22 / auditoría DB-05).
-- Cómo ejecutar: SQL Editor del proyecto de desarrollo, o
--   node --env-file=.env.local ops/apply-migrations.mjs --test grace
-- Resultado esperado: todas las filas de r_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: la función se redefine solo dentro de la transacción.
-- =============================================================================

begin;

create temporary table r_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_d4  uuid := 'c1000000-0000-4000-8000-000000000001'; -- vencido hace 4 días
  v_d6  uuid := 'c1000000-0000-4000-8000-000000000002'; -- vencido hace 6 días
  v_d8  uuid := 'c1000000-0000-4000-8000-000000000003'; -- vencido hace 8 días
  v_now timestamptz := timezone('utc', now());
  v_e jsonb;
  v_all jsonb;
begin
  insert into public.tenants (id, slug, name, country_code, status, paid_until)
  values
    (v_d4, 'gr-4', 'Gr 4', 'EC', 'active', v_now - interval '4 days'),
    (v_d6, 'gr-6', 'Gr 6', 'EC', 'active', v_now - interval '6 days'),
    (v_d8, 'gr-8', 'Gr 8', 'EC', 'active', v_now - interval '8 days');

  perform set_config('request.jwt.claim.role', 'service_role', true);

  -- GR1: la función existe y vale 5 (el valor que había escrito a mano).
  begin
    insert into r_results values ('GR1', public.billing_grace_days() = 5,
      format('billing_grace_days()=%s', public.billing_grace_days()));
  exception when others then insert into r_results values ('GR1', false, 'error: ' || sqlerrm);
  end;

  -- GR7: billing_grace_days() fija su search_path (DB-05 bis: aviso del linter de Supabase).
  begin
    insert into r_results values ('GR7',
      exists (
        select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.proname = 'billing_grace_days'
          and exists (select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) cfg where cfg like 'search_path=%')
      ),
      'billing_grace_days() fija search_path');
  exception when others then insert into r_results values ('GR7', false, 'error: ' || sqlerrm);
  end;

  -- GR2: el comportamiento actual se conserva: 4 días → activo; 6 días → pausado.
  begin
    insert into r_results values ('GR2',
      public.tenant_entitlements(v_d4) ->> 'effective_status' = 'active'
        and (public.tenant_entitlements(v_d4) ->> 'grace_days')::int = 5
        and public.tenant_entitlements(v_d6) ->> 'effective_status' = 'paused',
      format('4d=%s 6d=%s grace_days=%s', public.tenant_entitlements(v_d4) ->> 'effective_status',
        public.tenant_entitlements(v_d6) ->> 'effective_status', public.tenant_entitlements(v_d4) ->> 'grace_days'));
  exception when others then insert into r_results values ('GR2', false, 'error: ' || sqlerrm);
  end;

  -- GR3: cambiar la constante en UN sitio cambia el resultado: con 10 días, 8 días sigue activo.
  begin
    execute 'create or replace function public.billing_grace_days() returns integer language sql immutable as ''select 10''';
    v_e := public.tenant_entitlements(v_d8);
    insert into r_results values ('GR3',
      v_e ->> 'effective_status' = 'active' and (v_e ->> 'grace_days')::int = 10,
      format('con 10 días: 8d=%s grace_days=%s', v_e ->> 'effective_status', v_e ->> 'grace_days'));
  exception when others then insert into r_results values ('GR3', false, 'error: ' || sqlerrm);
  end;

  -- GR4: el listado de negocios refleja el mismo valor (no tiene su propia copia).
  begin
    select coalesce(jsonb_agg(x), '[]'::jsonb) into v_all from public.tenants_with_entitlements() as x;
    select e into v_e from jsonb_array_elements(v_all) e where e ->> 'id' = v_d8::text;
    insert into r_results values ('GR4',
      v_e #>> '{entitlements,effective_status}' = 'active' and (v_e #>> '{entitlements,grace_days}')::int = 10,
      format('listado: 8d=%s grace_days=%s', v_e #>> '{entitlements,effective_status}', v_e #>> '{entitlements,grace_days}'));
  exception when others then insert into r_results values ('GR4', false, 'error: ' || sqlerrm);
  end;

  -- GR5: tenant_entitlements ya no lleva el 5 escrito a mano.
  begin
    insert into r_results values ('GR5',
      pg_get_functiondef('public.tenant_entitlements(uuid)'::regprocedure) not like '%v_grace_days integer := 5%'
        and pg_get_functiondef('public.tenant_entitlements(uuid)'::regprocedure) like '%billing_grace_days()%',
      'sin literal; usa billing_grace_days()');
  exception when others then insert into r_results values ('GR5', false, 'error: ' || sqlerrm);
  end;

  -- GR6: la función de la constante no es accesible desde la API.
  begin
    insert into r_results values ('GR6',
      not has_function_privilege('anon', 'public.billing_grace_days()', 'execute')
        and not has_function_privilege('authenticated', 'public.billing_grace_days()', 'execute')
        and has_function_privilege('service_role', 'public.billing_grace_days()', 'execute'),
      'solo service_role');
  exception when others then insert into r_results values ('GR6', false, 'error: ' || sqlerrm);
  end;
end;
$$;

select test_id, passed, detail from r_results order by test_id;

rollback;
