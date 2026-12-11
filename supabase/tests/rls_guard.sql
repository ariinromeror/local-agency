-- =============================================================================
-- Propósito: reglas de seguridad que NINGUNA migración futura puede romper (DB-07 / T27):
--   RG1  toda tabla de public tiene RLS activado (sin RLS, la tabla queda abierta);
--   RG2  ningún rol de la API (anon, authenticated) puede escribir en tablas de public:
--        las escrituras pasan por service_role (agency-api, Workers, n8n);
--   RG3  toda función security definer fija search_path (regla 010 §6; evita secuestro de rutas);
--   RG4  las únicas funciones de public (no trigger ni de extensión) que anon o authenticated pueden
--        ejecutar son las 4 del panel: is_tenant_member, tenant_entitlements, panel_store_catalog y
--        panel_store_settings;
--   RG5  push_subscriptions (aparatos de avisos) tiene RLS y ni anon ni authenticated pueden leerla.
-- Cómo ejecutar: SQL Editor del proyecto de desarrollo, node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test rls_guard
-- Resultado esperado: todas las filas de g_results con passed = true.
-- Solo lee el catálogo: no crea ni modifica nada.
-- =============================================================================

begin;

create temporary table g_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_bad text;
begin
  -- RG1: tablas de public sin RLS.
  select string_agg(c.relname, ', ' order by c.relname) into v_bad
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity;
  insert into g_results values ('RG1', v_bad is null,
    format('tablas de public sin RLS: %s', coalesce(v_bad, 'ninguna')));

  -- RG2: anon/authenticated con privilegios de escritura sobre tablas de public.
  select string_agg(distinct c.relname || '(' || r.rolname || ')', ', ') into v_bad
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  cross join (select rolname from pg_roles where rolname in ('anon', 'authenticated')) r
  where n.nspname = 'public' and c.relkind in ('r', 'p')
    and has_table_privilege(r.rolname, c.oid, 'insert,update,delete,truncate,references,trigger');
  insert into g_results values ('RG2', v_bad is null,
    format('escritura para la API en: %s', coalesce(v_bad, 'ninguna')));

  -- RG3: funciones security definer de public sin search_path fijado.
  select string_agg(p.proname, ', ' order by p.proname) into v_bad
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.prosecdef
    and not exists (select 1 from unnest(coalesce(p.proconfig, '{}'::text[])) cfg where cfg like 'search_path=%');
  insert into g_results values ('RG3', v_bad is null,
    format('security definer sin search_path: %s', coalesce(v_bad, 'ninguna')));

  -- RG4: funciones de public ejecutables por anon o authenticated, fuera de las 4 previstas.
  select string_agg(distinct p.proname, ', ' order by p.proname) into v_bad
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.prorettype <> 'pg_catalog.trigger'::pg_catalog.regtype
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
    and p.proname not in ('is_tenant_member', 'tenant_entitlements', 'panel_store_catalog', 'panel_store_settings')
    and (has_function_privilege('anon', p.oid, 'execute') or has_function_privilege('authenticated', p.oid, 'execute'));
  insert into g_results values ('RG4', v_bad is null,
    format('funciones ejecutables por la API fuera de las 4 previstas: %s', coalesce(v_bad, 'ninguna')));

  -- RG5: push_subscriptions guarda endpoints y claves de aparatos: RLS activo y sin lectura para la API.
  insert into g_results values ('RG5',
    coalesce((select c.relrowsecurity from pg_class c where c.oid = 'public.push_subscriptions'::regclass), false)
      and not has_table_privilege('anon', 'public.push_subscriptions', 'select')
      and not has_table_privilege('authenticated', 'public.push_subscriptions', 'select'),
    'push_subscriptions con RLS y sin select para anon ni authenticated');
end;
$$;

select test_id, passed, detail from g_results order by test_id;

rollback;
