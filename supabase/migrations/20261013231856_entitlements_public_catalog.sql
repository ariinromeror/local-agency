-- Paso 2.6: tenant_entitlements y public_catalog.
-- Sin seed. Límites de usage son placeholders del MVP (ajustar en fases 7/9).

-- Entitlements: única fuente de permisos para Worker / n8n / miembros
create or replace function public.tenant_entitlements(p_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_role text;
  v_status public.tenant_status;
  v_period text;
  v_usage jsonb;
  v_enabled boolean;
begin
  v_role := coalesce(auth.role(), '');

  if v_role = 'authenticated' then
    if not public.is_tenant_member(p_tenant_id) then
      return null;
    end if;
  elsif v_role is distinct from 'service_role' then
    return null;
  end if;

  select t.status
  into v_status
  from public.tenants as t
  where t.id = p_tenant_id;

  if not found then
    return null;
  end if;

  v_enabled := v_status in ('trialing', 'active');
  v_period := to_char(timezone('utc', now()), 'YYYY-MM');

  select coalesce(jsonb_object_agg(uc.metric, uc.count), '{}'::jsonb)
  into v_usage
  from public.usage_counters as uc
  where uc.tenant_id = p_tenant_id
    and uc.period = v_period;

  return jsonb_build_object(
    'status', v_status,
    'messaging_enabled', v_enabled,
    'web_rebuild_enabled', v_enabled,
    'ai_enabled', false,
    'period', v_period,
    -- Placeholders MVP: no son cuotas contractuales; se revisan en fases 7/9
    'limits', jsonb_build_object(
      'outbound_messages', 1000,
      'ai_calls', 0
    ),
    'usage', v_usage
  );
end;
$$;

revoke all on function public.tenant_entitlements(uuid) from public;
revoke all on function public.tenant_entitlements(uuid) from anon;
grant execute on function public.tenant_entitlements(uuid) to authenticated;
grant execute on function public.tenant_entitlements(uuid) to service_role;

-- Catálogo público (solo columnas y filas seguras)
-- La vista lee con privilegios del dueño; la seguridad depende
-- de las columnas y del filtro. No añadir columnas sin revisión.
create view public.public_catalog
with (security_invoker = false)
as
select
  ci.tenant_id,
  t.slug as tenant_slug,
  ci.sku,
  ci.name,
  ci.price_minor,
  ci.currency,
  ci.options,
  ci.image_url,
  ci.updated_at
from public.catalog_items as ci
inner join public.tenants as t
  on t.id = ci.tenant_id
where ci.active = true
  and t.status in ('trialing', 'active');

grant select on public.public_catalog to anon, authenticated;

revoke all on table public.catalog_items from anon, authenticated;
revoke all on table public.tenants from anon, authenticated;
