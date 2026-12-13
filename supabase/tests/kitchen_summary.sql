-- =============================================================================
-- Propósito: pruebas de la migración 20261217120000 (kitchen_period_summary, «Gané» de Mi Cocina).
-- Cómo ejecutar: node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test kitchen_summary
-- Resultado esperado: todas las filas de ks_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK.
-- =============================================================================

begin;

create temporary table ks_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;
grant all on ks_results to public;

do $$
declare
  v_a  uuid := 'fd000000-0000-4000-8000-000000000001';
  v_b  uuid := 'fd000000-0000-4000-8000-000000000002';
  v_ua uuid := 'fd000000-0000-4000-8000-0000000000a1';
  v_arroz uuid;
  v_now timestamptz := now();
  v_out jsonb;
  v_ok boolean;
begin
  insert into public.tenants (id, slug, name, country_code, status, catalog_source)
  values (v_a, 'ks-a', 'Ks a', 'EC', 'active', 'panel'),
         (v_b, 'ks-b', 'Ks b', 'EC', 'active', 'panel');
  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  values
    ('00000000-0000-0000-0000-000000000000', v_ua, 'authenticated', 'authenticated', 'ks-a@ejemplo.com',
     extensions.crypt('x', extensions.gen_salt('bf')), v_now, '{}'::jsonb, '{}'::jsonb, v_now, v_now);
  insert into public.tenant_members (tenant_id, user_id, role) values (v_a, v_ua, 'owner');

  insert into public.kitchen_ingredients (tenant_id, name, unit, price_minor)
  values (v_a, 'Arroz', 'kg', 100) returning id into v_arroz;

  -- Marzo 2026: 3 ventas de 1200 con ingredientes 500 cada una (día 5) y un gasto de 30000.
  insert into public.kitchen_sales (tenant_id, dish_name, qty, unit_price_minor, ingredients_cost_minor, source, sold_on)
  values (v_a, 'Paella', 1, 1200, 500, 'panel', '2026-03-05'),
         (v_a, 'Paella', 1, 1200, 500, 'panel', '2026-03-05'),
         (v_a, 'Paella', 1, 1200, 500, 'panel', '2026-03-05');
  insert into public.kitchen_expenses (tenant_id, kind, amount_minor, spent_on)
  values (v_a, 'luz', 30000, '2026-03-02');
  -- El dueño estima 300 platos al mes.
  insert into public.kitchen_settings (tenant_id, monthly_dishes_estimate) values (v_a, 300);

  set local role service_role;
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);

  -- KS1: el mes de marzo → vendí 3600, ingredientes 1500, gastos 30000, gané −27900.
  begin
    v_out := public.kitchen_period_summary(v_a, '2026-03-01', '2026-03-31');
    v_ok := (v_out ->> 'soldMinor')::int = 3600
      and (v_out ->> 'dishesSold')::int = 3
      and (v_out ->> 'ingredientsCostMinor')::int = 1500
      and (v_out ->> 'expensesMinor')::int = 30000
      and (v_out ->> 'earnedMinor')::int = -27900;
    insert into ks_results values ('KS1', v_ok, v_out::text);
  end;

  -- KS2: una compra de 1000 se muestra aparte y NO cambia «Gané».
  begin
    reset role;
    insert into public.kitchen_purchases (tenant_id, ingredient_id, quantity, remaining, total_minor, bought_on)
    values (v_a, v_arroz, 5, 5, 1000, '2026-03-04');
    set local role service_role;
    v_out := public.kitchen_period_summary(v_a, '2026-03-01', '2026-03-31');
    v_ok := (v_out ->> 'boughtMinor')::int = 1000 and (v_out ->> 'earnedMinor')::int = -27900;
    insert into ks_results values ('KS2', v_ok, v_out::text);
  end;

  -- KS3: las reservas canceladas no cuentan.
  begin
    reset role;
    insert into public.kitchen_reservations (tenant_id, name, phone, day, time, people, status)
    values (v_a, 'Ana', '0991111111', '2026-03-06', '20:00', 2, 'confirmada'),
           (v_a, 'Beto', '0992222222', '2026-03-06', '21:00', 4, 'pendiente'),
           (v_a, 'Cris', '0993333333', '2026-03-06', '21:30', 3, 'cancelada');
    set local role service_role;
    v_out := public.kitchen_period_summary(v_a, '2026-03-06', '2026-03-06');
    v_ok := (v_out ->> 'reservations')::int = 2;
    insert into ks_results values ('KS3', v_ok, v_out::text);
  end;

  -- KS4: un día (5 de marzo, 3 platos): sin ventas en febrero se usa la estimación (300):
  -- reparto = ceil(30000 / 300) = 100 → gastos 300, gané 3600 − 1500 − 300 = 1800.
  begin
    v_out := public.kitchen_period_summary(v_a, '2026-03-05', '2026-03-05');
    v_ok := (v_out ->> 'expensesMinor')::int = 300 and (v_out ->> 'earnedMinor')::int = 1800;
    insert into ks_results values ('KS4', v_ok, v_out::text);
  end;

  -- KS5: con 100 raciones vendidas en febrero → reparto 300 → gastos 900, gané 1200.
  begin
    reset role;
    insert into public.kitchen_sales (tenant_id, dish_name, qty, unit_price_minor, ingredients_cost_minor, source, sold_on)
    values (v_a, 'Paella', 100, 1200, 50000, 'panel', '2026-02-10');
    set local role service_role;
    v_out := public.kitchen_period_summary(v_a, '2026-03-05', '2026-03-05');
    v_ok := (v_out ->> 'expensesMinor')::int = 900 and (v_out ->> 'earnedMinor')::int = 1200;
    insert into ks_results values ('KS5', v_ok, v_out::text);
  end;

  -- KS6: día 1 de abril sin gastos: usa los de marzo (30000) y las 3 raciones de marzo → reparto 10000.
  begin
    reset role;
    insert into public.kitchen_sales (tenant_id, dish_name, qty, unit_price_minor, ingredients_cost_minor, source, sold_on)
    values (v_a, 'Paella', 1, 1200, 500, 'panel', '2026-04-01');
    set local role service_role;
    v_out := public.kitchen_period_summary(v_a, '2026-04-01', '2026-04-01');
    v_ok := (v_out ->> 'expensesMinor')::int = 10000 and (v_out ->> 'earnedMinor')::int = 1200 - 500 - 10000;
    insert into ks_results values ('KS6', v_ok, v_out::text);
  end;

  -- KS7: negocio sin nada → todo en cero, y un día sin ventas no reparte gastos.
  begin
    v_out := public.kitchen_period_summary(v_b, '2026-03-01', '2026-03-31');
    v_ok := (v_out ->> 'soldMinor')::int = 0 and (v_out ->> 'earnedMinor')::int = 0
      and (v_out ->> 'reservations')::int = 0 and (v_out ->> 'boughtMinor')::int = 0;
    v_out := public.kitchen_period_summary(v_a, '2026-03-20', '2026-03-20');
    v_ok := v_ok and (v_out ->> 'expensesMinor')::int = 0 and (v_out ->> 'earnedMinor')::int = 0;
    insert into ks_results values ('KS7', v_ok, v_out::text);
  end;

  -- KS8: negocios separados y solo service_role la ejecuta; fechas al revés dan error.
  begin
    v_out := public.kitchen_period_summary(v_b, '2026-03-01', '2026-03-31');
    v_ok := (v_out ->> 'soldMinor')::int = 0;
    begin perform public.kitchen_period_summary(v_a, '2026-03-31', '2026-03-01'); v_ok := false;
    exception when check_violation then null; end;
    reset role;
    set local role authenticated;
    perform set_config('request.jwt.claims', json_build_object('sub', v_ua, 'role', 'authenticated')::text, true);
    begin perform public.kitchen_period_summary(v_a, '2026-03-01', '2026-03-31'); v_ok := false;
    exception when insufficient_privilege then null; end;
    reset role;
    insert into ks_results values ('KS8', v_ok, 'aislamiento y permisos');
  end;
end;
$$;

select test_id, passed, detail from ks_results order by test_id;

rollback;
