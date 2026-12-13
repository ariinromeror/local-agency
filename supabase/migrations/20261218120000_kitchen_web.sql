-- =============================================================================
-- Mini horeca, fase 5: la carta de la web sale de los Platos (D6, D7).
-- Cada plato con show_on_web tiene un espejo en catalog_items (sku 'plato-'||id). Lo escriben
-- triggers en la misma transacción que cambia platos, líneas, compras o ventas. «Agotado» =
-- algún ingrediente con inventario llevado (tiene compras) no alcanza para una ración; un
-- ingrediente sin compras nunca agota. Los pedidos web descuentan ingredientes al confirmarse.
-- =============================================================================

alter table public.kitchen_dishes
  add column show_on_web boolean not null default true;

create function public.kitchen_dish_sold_out(p_tenant uuid, p_dish uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
      from public.kitchen_dish_items di
      join public.kitchen_stock s
        on s.tenant_id = di.tenant_id and s.ingredient_id = di.ingredient_id
     where di.tenant_id = p_tenant and di.dish_id = p_dish
       and s.tracked and s.on_hand < di.quantity);
$$;

create function public.kitchen_sync_dish_to_catalog(p_tenant uuid, p_dish uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dish record;
  v_currency text;
begin
  select d.name, d.sale_price_minor, d.show_on_web into v_dish
    from public.kitchen_dishes d where d.tenant_id = p_tenant and d.id = p_dish;
  if not found or not v_dish.show_on_web then
    delete from public.catalog_items where tenant_id = p_tenant and sku = 'plato-' || p_dish;
    return;
  end if;
  select c.currency into v_currency
    from public.tenants t left join public.countries c on c.code = t.country_code
   where t.id = p_tenant;
  insert into public.catalog_items (tenant_id, sku, name, price_minor, currency, category, active)
  values (p_tenant, 'plato-' || p_dish, v_dish.name, v_dish.sale_price_minor,
          coalesce(v_currency, 'USD'), 'Platos', not public.kitchen_dish_sold_out(p_tenant, p_dish))
  on conflict (tenant_id, sku) do update
    set name = excluded.name, price_minor = excluded.price_minor, currency = excluded.currency,
        category = excluded.category, active = excluded.active, updated_at = clock_timestamp();
end;
$$;

create function public.kitchen_dishes_sync_trg() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    delete from public.catalog_items where tenant_id = old.tenant_id and sku = 'plato-' || old.id;
  else
    perform public.kitchen_sync_dish_to_catalog(new.tenant_id, new.id);
  end if;
  return null;
end;
$$;

create function public.kitchen_dish_items_sync_trg() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    perform public.kitchen_sync_dish_to_catalog(old.tenant_id, old.dish_id);
  else
    perform public.kitchen_sync_dish_to_catalog(new.tenant_id, new.dish_id);
  end if;
  return null;
end;
$$;

create function public.kitchen_purchases_sync_trg() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_tenant uuid := coalesce(new.tenant_id, old.tenant_id);
  v_ing uuid := coalesce(new.ingredient_id, old.ingredient_id);
  v_dish uuid;
begin
  for v_dish in
    select distinct di.dish_id from public.kitchen_dish_items di
     where di.tenant_id = v_tenant and di.ingredient_id = v_ing
  loop
    perform public.kitchen_sync_dish_to_catalog(v_tenant, v_dish);
  end loop;
  return null;
end;
$$;

create trigger kitchen_dishes_sync
  after insert or update or delete on public.kitchen_dishes
  for each row execute function public.kitchen_dishes_sync_trg();
create trigger kitchen_dish_items_sync
  after insert or update or delete on public.kitchen_dish_items
  for each row execute function public.kitchen_dish_items_sync_trg();
create trigger kitchen_purchases_sync
  after insert or update or delete on public.kitchen_purchases
  for each row execute function public.kitchen_purchases_sync_trg();

revoke all on function public.kitchen_dish_sold_out(uuid, uuid) from public, anon, authenticated;
revoke all on function public.kitchen_sync_dish_to_catalog(uuid, uuid) from public, anon, authenticated;
revoke all on function public.kitchen_dishes_sync_trg() from public, anon, authenticated;
revoke all on function public.kitchen_dish_items_sync_trg() from public, anon, authenticated;
revoke all on function public.kitchen_purchases_sync_trg() from public, anon, authenticated;

-- «Se ve en la web» (interruptor del plato).
create function public.set_kitchen_dish_web(p_tenant uuid, p_dish uuid, p_show boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'set_kitchen_dish_web: only service_role may execute';
  end if;
  update public.kitchen_dishes set show_on_web = coalesce(p_show, true), updated_at = clock_timestamp()
   where tenant_id = p_tenant and id = p_dish returning id into v_id;
  if v_id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  return jsonb_build_object('status', 'saved');
end;
$$;
revoke all on function public.set_kitchen_dish_web(uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.set_kitchen_dish_web(uuid, uuid, boolean) to service_role;

-- Los platos que ya existen salen en la carta.
select public.kitchen_sync_dish_to_catalog(tenant_id, id) from public.kitchen_dishes;

-- Pedidos web: confirm_order (misma firma; permisos conservados) vende los platos del pedido.
-- Mismo cuerpo que 20261117120000_option_stock.sql más el bloque «Mini horeca».
create or replace function public.confirm_order(
  p_tenant uuid,
  p_order_code text,
  p_force boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ent jsonb;
  v_order_id uuid;
  v_status public.order_status;
  v_short jsonb;
  v_line record;
  v_dish uuid;
  v_sale jsonb;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'confirm_order: only service_role may execute';
  end if;

  if p_tenant is null or p_order_code is null then
    raise exception 'confirm_order: tenant and order_code are required';
  end if;

  v_ent := public.tenant_entitlements(p_tenant);
  if v_ent is null then
    raise exception 'confirm_order: tenant not found';
  end if;
  if coalesce((v_ent ->> 'messaging_enabled')::boolean, false) is not true then
    raise exception 'confirm_order: tenant not enabled';
  end if;

  -- Bloqueo 1: el pedido. Un pedido de otro negocio no se ve (not_found, sin tocarlo).
  select o.id, o.status
  into v_order_id, v_status
  from public.orders as o
  where o.tenant_id = p_tenant and o.order_code = p_order_code
  for update;

  if v_order_id is null then
    return jsonb_build_object('status', 'not_found', 'short', '[]'::jsonb);
  end if;

  if v_status is distinct from 'recibido' then
    return jsonb_build_object('status', 'already_confirmed', 'short', '[]'::jsonb);
  end if;

  -- Bloqueo 2: las filas de catálogo con stock controlado de los SKU del pedido, siempre en
  -- orden de id (evita bloqueos cruzados entre dos confirmaciones). Un producto por talla tiene
  -- stock (la suma), así que también entra.
  perform 1
  from public.catalog_items as ci
  where ci.tenant_id = p_tenant
    and ci.stock is not null
    and ci.sku in (select oi.sku from public.order_items as oi where oi.order_id = v_order_id)
  order by ci.id
  for update;

  -- Lo que faltaría: por SKU (cantidad total) o por SKU y talla (producto con mapa). Una talla
  -- que el producto no tiene cuenta como 0.
  select coalesce(
    jsonb_agg(
      case when s.opt is null then
        jsonb_build_object('sku', s.sku, 'name', ci.name, 'qty', s.qty, 'stock', ci.stock)
      else
        jsonb_build_object('sku', s.sku, 'name', ci.name, 'qty', s.qty,
          'stock', coalesce((ci.option_stock ->> s.opt)::integer, 0), 'option', s.opt)
      end
      order by s.sku, s.opt
    ),
    '[]'::jsonb
  )
  into v_short
  from (
    select oi.sku,
           case when c.option_stock is null then null
                else public.order_line_option(oi.options, c.option_stock) end as opt,
           sum(oi.qty) as qty
    from public.order_items as oi
    join public.catalog_items as c
      on c.tenant_id = p_tenant and c.sku = oi.sku and c.stock is not null
    where oi.order_id = v_order_id
    group by 1, 2
  ) as s
  join public.catalog_items as ci
    on ci.tenant_id = p_tenant and ci.sku = s.sku and ci.stock is not null
  where (s.opt is null and s.qty > ci.stock)
     or (s.opt is not null and s.qty > coalesce((ci.option_stock ->> s.opt)::integer, 0));

  if jsonb_array_length(v_short) > 0 and coalesce(p_force, false) is not true then
    return jsonb_build_object('status', 'short', 'short', v_short);
  end if;

  -- Cantidad total, como antes.
  update public.catalog_items as ci
  set stock = greatest(ci.stock - s.qty, 0)
  from (
    select oi.sku, sum(oi.qty) as qty
    from public.order_items as oi
    where oi.order_id = v_order_id
    group by oi.sku
  ) as s
  where ci.tenant_id = p_tenant and ci.sku = s.sku and ci.stock is not null
    and ci.option_stock is null;

  -- Por talla: baja solo la talla pedida (una que no existe no se crea); el trigger recalcula stock.
  for v_line in
    select oi.sku, public.order_line_option(oi.options, c.option_stock) as opt, sum(oi.qty) as qty
    from public.order_items as oi
    join public.catalog_items as c
      on c.tenant_id = p_tenant and c.sku = oi.sku and c.option_stock is not null
    where oi.order_id = v_order_id
    group by 1, 2
  loop
    update public.catalog_items
    set option_stock = jsonb_set(option_stock, array[v_line.opt],
      to_jsonb(greatest((option_stock ->> v_line.opt)::integer - v_line.qty, 0)))
    where tenant_id = p_tenant and sku = v_line.sku and option_stock ? v_line.opt;
  end loop;

  -- Mini horeca: cada plato del pedido es una venta de cocina (descuenta ingredientes) AL CONFIRMAR,
  -- con el precio de la línea del pedido (el precio vivo que pagó el cliente). Un plato borrado
  -- después de pedirlo no vende nada. Confirmar dos veces no repite: arriba ya salió
  -- «already_confirmed».
  for v_line in
    select oi.sku, oi.qty, oi.unit_price_minor
    from public.order_items as oi
    where oi.order_id = v_order_id and oi.sku like 'plato-%'
    order by oi.sku
  loop
    begin
      v_dish := substr(v_line.sku, 7)::uuid;
    exception when invalid_text_representation then
      continue;
    end;
    v_sale := public.sell_kitchen_dish(
      p_tenant, v_dish, v_line.qty, 'web', v_order_id,
      (now() at time zone coalesce(
        (select c.timezone from public.tenants t
           left join public.countries c on c.code = t.country_code
          where t.id = p_tenant), 'UTC'))::date);
    if v_sale ->> 'status' = 'sold' then
      update public.kitchen_sales
         set unit_price_minor = v_line.unit_price_minor
       where id = (v_sale ->> 'sale_id')::uuid;
    end if;
  end loop;

  update public.orders
  set status = 'confirmado', confirmed_at = now()
  where id = v_order_id;

  return jsonb_build_object('status', 'confirmed', 'short', v_short);
end;
$$;
