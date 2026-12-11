-- Semana corta del panel, bloque 1: el panel necesita saber en qué zona horaria vive cada negocio
-- para que «Hoy», «Ayer» y los filtros por día cuenten desde la medianoche del negocio y no la del
-- celular del dueño.
--
-- owner_memberships(p_user) devuelve ahora también 'timezone' (texto IANA, por ejemplo
-- 'America/Guayaquil'), que sale de countries.timezone por el country_code del negocio. Es la misma
-- función de 20261110120000_owner_panel.sql con una clave más; mismo cuerpo, mismos permisos
-- (solo service_role) y mismo error si no es service_role. Si el negocio no tuviera país, la clave
-- sale null y owner-api responde 503 solo en las rutas que necesitan la zona.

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
