-- Corrección de grants tras 2.6 (revoke amplio). Solo permisos; sin tablas ni funciones.
-- No conceder SELECT a authenticated sobre inbound_events, audit_log
-- ni error_log: son internas, sin política.

revoke all on all tables in schema public from anon;

grant select on public.public_catalog to anon;

revoke insert, update, delete, truncate, references, trigger
  on all tables in schema public
  from authenticated;

grant select on
  public.tenants,
  public.tenant_members,
  public.tenant_integrations,
  public.catalog_items,
  public.customers,
  public.consents,
  public.orders,
  public.order_items,
  public.messages,
  public.outbound_messages,
  public.message_templates,
  public.usage_counters
  to authenticated;
