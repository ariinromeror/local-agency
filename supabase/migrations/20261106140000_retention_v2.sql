-- Auditoría DB-02: la purga de datos personales no cubría todas las tablas.
--
-- Esta versión de public.purge_retention() mantiene lo que ya hacía y añade:
--   * inbound_events (cuerpo crudo del webhook, con teléfonos y mensajes): se borra
--     lo de más de 30 días, y todo lo de un negocio cancelado hace más de 60 días.
--   * error_log: se borra lo de más de 90 días.
--   * orders de un negocio cancelado hace más de 60 días: se ANONIMIZAN (no se borran,
--     para conservar códigos y totales): customer_wa_id, buyer_name y delivery_address
--     pierden los datos personales. fulfillment_method pasa a 'pickup' porque la
--     restricción orders_delivery_address_by_method_check exige dirección nula en 'pickup'.
-- audit_log no se purga: es el registro de acciones y no guarda datos personales.
--
-- Idempotente: una segunda ejecución no cambia nada. Ejecutar a mano:
--   select public.purge_retention();
-- Solo dueño/service (revoke a public, anon, authenticated). Se programa en la tarea T09.

create or replace function public.purge_retention()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := timezone('utc', now());
  -- Negocios cancelados hace más de 60 días.
  v_gone uuid[];
begin
  select coalesce(array_agg(t.id), '{}')
  into v_gone
  from public.tenants as t
  where t.status = 'canceled'
    and t.updated_at < (v_now - interval '60 days');

  -- Messages con más de 30 días (todos los negocios).
  delete from public.messages
  where created_at < (v_now - interval '30 days');

  -- Buzón del webhook: más de 30 días, o de un negocio cancelado hace más de 60.
  delete from public.inbound_events
  where created_at < (v_now - interval '30 days')
     or tenant_id = any (v_gone);

  -- Errores: más de 90 días.
  delete from public.error_log
  where created_at < (v_now - interval '90 days');

  -- Datos de negocios cancelados hace más de 60 días (no borra tenants ni pedidos).
  delete from public.consents where tenant_id = any (v_gone);
  delete from public.customers where tenant_id = any (v_gone);
  delete from public.catalog_items where tenant_id = any (v_gone);
  delete from public.messages where tenant_id = any (v_gone);
  delete from public.outbound_messages where tenant_id = any (v_gone);
  delete from public.usage_counters where tenant_id = any (v_gone);

  -- Pedidos de esos negocios: anonimizar (solo filas que aún tengan datos personales).
  update public.orders
  set customer_wa_id = 'anon',
      buyer_name = 'Anónimo',
      delivery_address = null,
      fulfillment_method = 'pickup'
  where tenant_id = any (v_gone)
    and (
      customer_wa_id is distinct from 'anon'
      or buyer_name is distinct from 'Anónimo'
      or delivery_address is not null
      or fulfillment_method is distinct from 'pickup'
    );
end;
$$;

revoke execute on function public.purge_retention() from public;
revoke execute on function public.purge_retention() from anon;
revoke execute on function public.purge_retention() from authenticated;
