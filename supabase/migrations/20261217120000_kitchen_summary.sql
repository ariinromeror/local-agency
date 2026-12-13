-- =============================================================================
-- Mini horeca, fase 4: «Hoy» y «Resumen del mes». Una sola cuenta para todo (D8):
--   gané = vendí − coste de ingredientes de lo vendido − gastos.
-- «Compré» se devuelve aparte y no se resta. Solo la ejecuta owner-api (service_role).
-- Un solo día: gastos = reparto (D1/D2/D3, igual que el semáforo) × platos vendidos ese día.
-- Varios días (un mes): gastos = los gastos anotados en esas fechas.
-- =============================================================================

create function public.kitchen_period_summary(p_tenant uuid, p_from date, p_to date)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sold bigint;
  v_dishes bigint;
  v_cost bigint;
  v_expenses bigint;
  v_bought bigint;
  v_reservations bigint;
  v_month date;
  v_fixed bigint;
  v_prev_sales bigint;
  v_estimate integer;
  v_per_month bigint;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'kitchen_period_summary: only service_role may execute';
  end if;
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'kitchen_period_summary: bad range' using errcode = 'check_violation';
  end if;

  select coalesce(sum(qty::bigint * unit_price_minor), 0),
         coalesce(sum(qty), 0),
         coalesce(sum(ingredients_cost_minor), 0)
    into v_sold, v_dishes, v_cost
    from public.kitchen_sales
   where tenant_id = p_tenant and sold_on between p_from and p_to;

  select coalesce(sum(total_minor), 0) into v_bought
    from public.kitchen_purchases
   where tenant_id = p_tenant and bought_on between p_from and p_to;

  select count(*) into v_reservations
    from public.kitchen_reservations
   where tenant_id = p_tenant and day between p_from and p_to and status <> 'cancelada';

  if p_from = p_to then
    v_month := date_trunc('month', p_from)::date;
    -- D2: gastos del mes; si va vacío, los del mes anterior.
    select coalesce(sum(amount_minor), 0) into v_fixed
      from public.kitchen_expenses
     where tenant_id = p_tenant and spent_on >= v_month and spent_on < v_month + interval '1 month';
    if v_fixed = 0 then
      select coalesce(sum(amount_minor), 0) into v_fixed
        from public.kitchen_expenses
       where tenant_id = p_tenant
         and spent_on >= v_month - interval '1 month' and spent_on < v_month;
    end if;
    -- D3: raciones vendidas el mes anterior; si no hay, la estimación del dueño.
    select coalesce(sum(qty), 0) into v_prev_sales
      from public.kitchen_sales
     where tenant_id = p_tenant
       and sold_on >= v_month - interval '1 month' and sold_on < v_month;
    select monthly_dishes_estimate into v_estimate
      from public.kitchen_settings where tenant_id = p_tenant;
    v_per_month := case when v_prev_sales > 0 then v_prev_sales else v_estimate end;
    v_expenses := case
      when v_per_month is null or v_per_month <= 0 then 0
      else ceil(v_fixed::numeric / v_per_month)::bigint * v_dishes
    end;
  else
    select coalesce(sum(amount_minor), 0) into v_expenses
      from public.kitchen_expenses
     where tenant_id = p_tenant and spent_on between p_from and p_to;
  end if;

  return jsonb_build_object(
    'soldMinor', v_sold,
    'dishesSold', v_dishes,
    'ingredientsCostMinor', v_cost,
    'expensesMinor', v_expenses,
    'boughtMinor', v_bought,
    'earnedMinor', v_sold - v_cost - v_expenses,
    'reservations', v_reservations
  );
end;
$$;

revoke all on function public.kitchen_period_summary(uuid, date, date) from public, anon, authenticated;
grant execute on function public.kitchen_period_summary(uuid, date, date) to service_role;
