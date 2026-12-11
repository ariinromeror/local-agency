-- Auditoría AR-05: listar los negocios hacía UNA consulta por cada negocio (tenant_entitlements
-- se llamaba una vez por fila, en serie) más la consulta de las filas. Lo usan GET /tenants y
-- el cron de publicación, y con decenas de negocios se llega al límite de subpeticiones de
-- Cloudflare Workers.
--
-- tenants_with_entitlements devuelve en UNA llamada cada negocio con las columnas que usa el
-- CRM y su entitlements, calculado con la misma public.tenant_entitlements (la regla de cobro
-- y gracia sigue en un solo sitio). Una fila jsonb por negocio, ordenada por slug.
--
-- Solo service_role (agency-api).

create function public.tenants_with_entitlements()
returns setof jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'tenants_with_entitlements: only service_role may execute';
  end if;

  return query
  select jsonb_build_object(
    'id', t.id,
    'slug', t.slug,
    'name', t.name,
    'country_code', t.country_code,
    'status', t.status,
    'paid_until', t.paid_until,
    'order_channel', t.order_channel,
    'fulfillment_methods', t.fulfillment_methods,
    'trial_days', t.trial_days,
    'plan_days', t.plan_days,
    'branding', t.branding,
    'entitlements', public.tenant_entitlements(t.id)
  )
  from public.tenants as t
  order by t.slug;
end;
$$;

revoke all on function public.tenants_with_entitlements() from public;
revoke all on function public.tenants_with_entitlements() from anon;
revoke all on function public.tenants_with_entitlements() from authenticated;
grant execute on function public.tenants_with_entitlements() to service_role;
