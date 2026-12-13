-- =============================================================================
-- Propósito: pruebas de la migración 20261220120000 (platos de ejemplo: kitchen_seed_sample).
-- Cómo ejecutar: node ops/run-sql-tests.mjs (CI) o
--   node --env-file=.env.local ops/apply-migrations.mjs --test kitchen_sample
-- Resultado esperado: todas las filas de ks_results con passed = true.
-- Todo corre dentro de BEGIN/ROLLBACK: crea negocios efímeros y los deshace al final.
-- =============================================================================

begin;

create temporary table ks_results (
  test_id text primary key,
  passed boolean not null,
  detail text not null
) on commit drop;

do $$
declare
  v_a uuid := 'fc000000-0000-4000-8000-000000000001';
  v_b uuid := 'fc000000-0000-4000-8000-000000000002';
  v_c uuid := 'fc000000-0000-4000-8000-000000000003';
  v_r boolean;
  v_ok boolean;
  v_n integer;
  v_low integer;
begin
  insert into public.tenants (id, slug, name, country_code, status, catalog_source)
  values (v_a, 'ks-a', 'Ks a', 'EC', 'active', 'panel'),
         (v_b, 'ks-b', 'Ks b', 'EC', 'active', 'panel'),
         (v_c, 'ks-c', 'Ks c', 'EC', 'active', 'panel');

  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);

  -- KS1: negocio nuevo → true, 6 platos, cada uno con 3–5 líneas, todo con su tenant_id.
  begin
    v_r := public.kitchen_seed_sample(v_a);
    select count(*) into v_n from public.kitchen_dishes where tenant_id = v_a;
    v_ok := v_r is true and v_n = 6
      and not exists (
        select 1 from public.kitchen_dishes d
        where d.tenant_id = v_a
          and (select count(*) from public.kitchen_dish_items i where i.dish_id = d.id and i.tenant_id = v_a)
              not between 3 and 5)
      and (select count(*) from public.kitchen_dish_items where tenant_id = v_a)
        = (select count(*) from public.kitchen_dish_items i join public.kitchen_dishes d on d.id = i.dish_id where d.tenant_id = v_a);
    insert into ks_results values ('KS1', v_ok, format('devuelve %s, platos = %s', v_r, v_n));
  end;

  -- KS2: segunda llamada → false, sin duplicar.
  begin
    v_r := public.kitchen_seed_sample(v_a);
    select count(*) into v_n from public.kitchen_dishes where tenant_id = v_a;
    insert into ks_results values ('KS2', v_r is false and v_n = 6
      and (select count(*) from public.kitchen_ingredients where tenant_id = v_a) = 13,
      format('devuelve %s, platos = %s', v_r, v_n));
  end;

  -- KS3: negocio con un plato propio → false, queda solo ese plato.
  begin
    insert into public.kitchen_dishes (tenant_id, name, sale_price_minor) values (v_b, 'Mi plato', 800);
    v_r := public.kitchen_seed_sample(v_b);
    select count(*) into v_n from public.kitchen_dishes where tenant_id = v_b;
    insert into ks_results values ('KS3', v_r is false and v_n = 1
      and not exists (select 1 from public.kitchen_ingredients where tenant_id = v_b),
      format('devuelve %s, platos = %s', v_r, v_n));
    -- y uno con solo un ingrediente propio también queda intacto
    insert into public.kitchen_ingredients (tenant_id, name, unit, price_minor) values (v_c, 'Sal', 'kg', 80);
    v_r := public.kitchen_seed_sample(v_c);
    insert into ks_results values ('KS3b', v_r is false
      and not exists (select 1 from public.kitchen_dishes where tenant_id = v_c)
      and (select count(*) from public.kitchen_ingredients where tenant_id = v_c) = 1,
      format('devuelve %s', v_r));
    delete from public.kitchen_ingredients where tenant_id = v_c;
  end;

  -- KS4: dos negocios cargados → nada cruzado.
  begin
    delete from public.kitchen_dishes where tenant_id = v_b;
    v_r := public.kitchen_seed_sample(v_b);
    select count(*) into v_n
      from public.kitchen_dish_items i
      join public.kitchen_dishes d on d.id = i.dish_id
      join public.kitchen_ingredients g on g.id = i.ingredient_id
      where i.tenant_id <> d.tenant_id or i.tenant_id <> g.tenant_id;
    insert into ks_results values ('KS4', v_r is true and v_n = 0
      and (select count(*) from public.kitchen_ingredients where tenant_id = v_a) = 13
      and (select count(*) from public.kitchen_ingredients where tenant_id = v_b) = 13
      and (select count(distinct id) from public.kitchen_ingredients where tenant_id in (v_a, v_b)) = 26,
      format('líneas cruzadas = %s', v_n));
  end;

  -- KS6: todo plato deja ganancia; solo la Hamburguesa deja poca (menos de 40 % del precio).
  begin
    with c as (
      select d.name, d.sale_price_minor,
             sum(i.quantity * g.price_minor) as cost
      from public.kitchen_dishes d
      join public.kitchen_dish_items i on i.dish_id = d.id
      join public.kitchen_ingredients g on g.id = i.ingredient_id
      where d.tenant_id = v_a
      group by d.id, d.name, d.sale_price_minor
    )
    select count(*) filter (where sale_price_minor <= cost),
           count(*) filter (where sale_price_minor > cost and (sale_price_minor - cost) < 0.4 * sale_price_minor)
      into v_n, v_low from c;
    insert into ks_results values ('KS6', v_n = 0 and v_low = 1
      and (select count(*) from (
            select d.name from public.kitchen_dishes d
            join public.kitchen_dish_items i on i.dish_id = d.id
            join public.kitchen_ingredients g on g.id = i.ingredient_id
            where d.tenant_id = v_a group by d.id, d.name, d.sale_price_minor
            having (d.sale_price_minor - sum(i.quantity * g.price_minor)) < 0.4 * d.sale_price_minor
              and d.name = 'Hamburguesa') x) = 1,
      format('sin ganancia = %s, ganancia baja = %s', v_n, v_low));
  end;

  -- KS5: como authenticated (y anon) lanza excepción.
  begin
    delete from public.kitchen_dishes where tenant_id = v_c;
    perform set_config('request.jwt.claims', json_build_object('role', 'authenticated')::text, true);
    v_ok := false;
    begin
      execute 'set local role authenticated';
      perform public.kitchen_seed_sample(v_c);
    exception when others then v_ok := true;
    end;
    execute 'reset role';
    perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
    insert into ks_results values ('KS5', v_ok
      and not exists (select 1 from public.kitchen_dishes where tenant_id = v_c)
      and not has_function_privilege('anon', 'public.kitchen_seed_sample(uuid)', 'execute')
      and not has_function_privilege('authenticated', 'public.kitchen_seed_sample(uuid)', 'execute')
      and has_function_privilege('service_role', 'public.kitchen_seed_sample(uuid)', 'execute'),
      'authenticated rechazado');
  end;
end;
$$;

select test_id, passed, detail from ks_results order by test_id;

rollback;
