-- Mi Cocina, paso 5: el panel necesita saber el rubro del negocio para mostrar «Platos» y «Gastos»
-- solo a los restaurantes. owner_memberships(p_user) devuelve ahora también 'template_id' (el rubro,
-- guardado en tenants.branding); null si el negocio no lo tiene. Mismo cuerpo y permisos que
-- 20261113120000_owner_memberships_timezone.sql con una clave más.

create or replace function public.owner_memberships(p_user uuid)
returns setof jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'owner_memberships: only service_role may execute';
  end if;

  return query
  select jsonb_build_object(
    'tenant_id', t.id,
    'name', t.name,
    'slug', t.slug,
    'currency', c.currency,
    'timezone', c.timezone,
    'template_id', t.branding ->> 'template_id',
    'entitlements', public.tenant_entitlements(t.id)
  )
  from public.tenant_members as m
  join public.tenants as t on t.id = m.tenant_id
  left join public.countries as c on c.code = t.country_code
  where m.user_id = p_user
  order by t.created_at, t.id;
end;
$$;

revoke all on function public.owner_memberships(uuid) from public;
revoke all on function public.owner_memberships(uuid) from anon;
revoke all on function public.owner_memberships(uuid) from authenticated;
grant execute on function public.owner_memberships(uuid) to service_role;
