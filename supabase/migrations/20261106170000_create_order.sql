-- T14 (ADR 021): el pedido se guarda en Supabase ANTES de avisar por Telegram o escribir en el Sheet.
--
-- public.create_order inserta la cabecera (orders) y las líneas (order_items) en UNA transacción
-- y de forma idempotente: un código repetido en el mismo negocio devuelve 'duplicate' sin tocar
-- nada. Hacerlo desde el Worker con dos peticiones REST podía dejar un pedido sin líneas si la
-- segunda fallaba.
--
-- Solo la clave de servicio (el Worker de pedidos). Comprueba que el negocio exista y esté
-- habilitado (tenant_entitlements: no pausado/cancelado y dentro de la gracia de cobro) y que el
-- total coincida con las líneas, así un cliente no puede guardar un total inventado.
--
-- p_items: [{"sku": text, "qty": int, "unit_price_minor": int, "options": {...}?}, ...]
-- Devuelve 'inserted' o 'duplicate'.

create function public.create_order(
  p_tenant_id uuid,
  p_order_code text,
  p_customer_wa_id text,
  p_buyer_name text,
  p_fulfillment_method text,
  p_delivery_address text,
  p_subtotal_minor integer,
  p_source text,
  p_items jsonb
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ent jsonb;
  v_sum bigint;
  v_id uuid;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'create_order: only service_role may execute';
  end if;

  if p_tenant_id is null or p_order_code is null or p_customer_wa_id is null
     or p_buyer_name is null or p_fulfillment_method is null
     or p_subtotal_minor is null or p_source is null or p_items is null then
    raise exception 'create_order: tenant_id, order_code, customer_wa_id, buyer_name, fulfillment_method, subtotal_minor, source and items are required';
  end if;

  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'create_order: items must be a non-empty array';
  end if;

  v_ent := public.tenant_entitlements(p_tenant_id);
  if v_ent is null then
    raise exception 'create_order: tenant not found';
  end if;
  if coalesce((v_ent ->> 'messaging_enabled')::boolean, false) is not true then
    raise exception 'create_order: tenant not enabled';
  end if;

  select coalesce(sum((i ->> 'qty')::integer * (i ->> 'unit_price_minor')::integer), 0)
  into v_sum
  from jsonb_array_elements(p_items) as i;
  if v_sum <> p_subtotal_minor then
    raise exception 'create_order: subtotal_minor does not match the items';
  end if;

  insert into public.orders (
    tenant_id, order_code, customer_wa_id, subtotal_minor, source,
    buyer_name, fulfillment_method, delivery_address
  ) values (
    p_tenant_id, p_order_code, p_customer_wa_id, p_subtotal_minor, p_source,
    p_buyer_name, p_fulfillment_method, p_delivery_address
  )
  on conflict (tenant_id, order_code) do nothing
  returning id into v_id;

  if v_id is null then
    return 'duplicate';
  end if;

  insert into public.order_items (tenant_id, order_id, sku, qty, options, unit_price_minor)
  select
    p_tenant_id,
    v_id,
    i ->> 'sku',
    (i ->> 'qty')::integer,
    coalesce(i -> 'options', '{}'::jsonb),
    (i ->> 'unit_price_minor')::integer
  from jsonb_array_elements(p_items) as i;

  return 'inserted';
end;
$$;

revoke all on function public.create_order(uuid, text, text, text, text, text, integer, text, jsonb)
  from public;
revoke all on function public.create_order(uuid, text, text, text, text, text, integer, text, jsonb)
  from anon;
revoke all on function public.create_order(uuid, text, text, text, text, text, integer, text, jsonb)
  from authenticated;
grant execute on function public.create_order(uuid, text, text, text, text, text, integer, text, jsonb)
  to service_role;
