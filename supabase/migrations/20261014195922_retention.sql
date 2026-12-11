-- Paso 2.9: retención de datos.
-- Propósito: purgar messages > 30 días y datos de negocio de tenants canceled
--   con updated_at > 60 días (no borra la fila de tenants ni orders/order_items).
-- Cómo ejecutar a mano (SQL Editor, proyecto de desarrollo):
--   select public.purge_retention();
-- Solo permisos de dueño/service (revoke a public/anon/authenticated).

create or replace function public.purge_retention()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Messages con más de 30 días (todos los tenants)
  delete from public.messages
  where created_at < (timezone('utc', now()) - interval '30 days');

  -- Datos de tenants canceled hace más de 60 días (no borra tenants ni pedidos)
  delete from public.consents
  where tenant_id in (
    select t.id
    from public.tenants as t
    where t.status = 'canceled'
      and t.updated_at < (timezone('utc', now()) - interval '60 days')
  );

  delete from public.customers
  where tenant_id in (
    select t.id
    from public.tenants as t
    where t.status = 'canceled'
      and t.updated_at < (timezone('utc', now()) - interval '60 days')
  );

  delete from public.catalog_items
  where tenant_id in (
    select t.id
    from public.tenants as t
    where t.status = 'canceled'
      and t.updated_at < (timezone('utc', now()) - interval '60 days')
  );

  delete from public.messages
  where tenant_id in (
    select t.id
    from public.tenants as t
    where t.status = 'canceled'
      and t.updated_at < (timezone('utc', now()) - interval '60 days')
  );

  delete from public.outbound_messages
  where tenant_id in (
    select t.id
    from public.tenants as t
    where t.status = 'canceled'
      and t.updated_at < (timezone('utc', now()) - interval '60 days')
  );

  delete from public.usage_counters
  where tenant_id in (
    select t.id
    from public.tenants as t
    where t.status = 'canceled'
      and t.updated_at < (timezone('utc', now()) - interval '60 days')
  );
end;
$$;

revoke execute on function public.purge_retention() from public;
revoke execute on function public.purge_retention() from anon;
revoke execute on function public.purge_retention() from authenticated;
