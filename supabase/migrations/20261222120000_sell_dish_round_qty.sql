-- Arreglo: «vender» con rendimiento (ej. 30 %) daba error 500 cuando la cantidad bruta tenía
-- más de 3 decimales y una toma al segundo lote salía menor que 0,001 (check quantity > 0).
-- Ahora la cantidad bruta se redondea a 3 decimales y las tomas < 0,001 se saltan.
-- «Vender»: coste y gasto con la cantidad bruta; sin precio = coste 0.
create or replace function public.sell_kitchen_dish(
  p_tenant uuid,
  p_dish uuid,
  p_qty integer,
  p_source text,
  p_order uuid,
  p_day date
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dish record;
  v_item record;
  v_lot record;
  v_sale uuid;
  v_need numeric;
  v_take numeric;
  v_cost numeric := 0;
  v_shortage jsonb := '[]'::jsonb;
  v_draws jsonb := '[]'::jsonb;
  v_d jsonb;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'sell_kitchen_dish: only service_role may execute';
  end if;
  if p_qty is null or p_qty < 1 or p_qty > 100 then
    raise exception 'sell_kitchen_dish: qty out of range' using errcode = 'check_violation';
  end if;
  select id, name, sale_price_minor into v_dish
    from public.kitchen_dishes where tenant_id = p_tenant and id = p_dish;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;

  for v_item in
    select di.ingredient_id, di.quantity, i.name, i.price_minor, i.yield_pct
      from public.kitchen_dish_items di
      join public.kitchen_ingredients i on i.tenant_id = di.tenant_id and i.id = di.ingredient_id
     where di.tenant_id = p_tenant and di.dish_id = p_dish
     order by i.name
  loop
    v_cost := v_cost + v_item.quantity * p_qty * coalesce(v_item.price_minor, 0) * 100 / v_item.yield_pct;
    if exists (select 1 from public.kitchen_purchases
                where tenant_id = p_tenant and ingredient_id = v_item.ingredient_id) then
      v_need := round(v_item.quantity * p_qty * 100 / v_item.yield_pct, 3);
      for v_lot in
        select id, remaining from public.kitchen_purchases
         where tenant_id = p_tenant and ingredient_id = v_item.ingredient_id and remaining > 0
         order by bought_on, created_at, id
           for update
      loop
        exit when v_need < 0.001;
        v_take := least(v_need, v_lot.remaining);
        update public.kitchen_purchases set remaining = remaining - v_take where id = v_lot.id;
        v_draws := v_draws || jsonb_build_object('purchase', v_lot.id, 'quantity', v_take);
        v_need := v_need - v_take;
      end loop;
      if v_need >= 0.001 then
        v_shortage := v_shortage || jsonb_build_object('ingredient', v_item.name, 'missing', v_need);
      end if;
    end if;
  end loop;

  insert into public.kitchen_sales
    (tenant_id, dish_id, dish_name, qty, unit_price_minor, ingredients_cost_minor,
     source, order_id, shortage, sold_on)
  values
    (p_tenant, v_dish.id, v_dish.name, p_qty, v_dish.sale_price_minor, round(v_cost)::integer,
     coalesce(p_source, 'panel'), p_order, v_shortage, p_day)
  returning id into v_sale;

  for v_d in select * from jsonb_array_elements(v_draws) loop
    insert into public.kitchen_sale_draws (sale_id, purchase_id, tenant_id, quantity)
    values (v_sale, (v_d ->> 'purchase')::uuid, p_tenant, (v_d ->> 'quantity')::numeric)
    on conflict (sale_id, purchase_id)
      do update set quantity = public.kitchen_sale_draws.quantity + excluded.quantity;
  end loop;

  return jsonb_build_object('status', 'sold', 'sale_id', v_sale, 'shortage', v_shortage);
end;
$$;
