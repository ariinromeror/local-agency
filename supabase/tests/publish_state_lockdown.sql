-- Propósito: anon y authenticated NO pueden leer tenant_publish_state.
-- Cómo ejecutar: pegar en el SQL Editor (todo corre en BEGIN/ROLLBACK, no persiste).
-- Resultado esperado: dos filas con passed = true.
begin;

create temporary table t_results (
  test_id text primary key,
  passed boolean not null
) on commit drop;

do $$
declare
  anon_blocked boolean := false;
  auth_blocked boolean := false;
begin
  set local role anon;
  begin
    perform 1 from public.tenant_publish_state limit 1;
  exception when insufficient_privilege then
    anon_blocked := true;
  end;
  reset role;

  set local role authenticated;
  begin
    perform 1 from public.tenant_publish_state limit 1;
  exception when insufficient_privilege then
    auth_blocked := true;
  end;
  reset role;

  insert into t_results values
    ('anon_select_blocked', anon_blocked),
    ('authenticated_select_blocked', auth_blocked);
end $$;

select * from t_results order by test_id;

rollback;
