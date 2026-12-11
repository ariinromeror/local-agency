-- Auditoría V-10: agency-api leía el jsonb tenants.branding COMPLETO, cambiaba una clave y
-- lo reescribía entero. Si dos operaciones coincidían (un cambio de site_url y el avance del
-- checklist de aprovisionamiento, por ejemplo) la última escritura borraba lo de la otra.
--
-- tenant_branding_merge cambia solo las claves indicadas, en UNA sentencia UPDATE: Postgres
-- bloquea la fila, y si otra escritura esperaba, vuelve a evaluar `branding` sobre el valor ya
-- confirmado, de modo que dos fusiones de claves distintas se conservan las dos.
--
--   p_patch  : objeto jsonb con las claves a añadir o sustituir (nivel superior)
--   p_remove : claves de nivel superior a eliminar
-- Devuelve el branding resultante. Solo service_role (agency-api).
--
-- Límite: la fusión es de primer nivel; dos escrituras simultáneas sobre la MISMA clave
-- (p. ej. dos avances del checklist, que viven dentro de "provisioning") siguen siendo
-- "la última gana".

create function public.tenant_branding_merge(
  p_tenant_id uuid,
  p_patch jsonb,
  p_remove text[] default '{}'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_branding jsonb;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'tenant_branding_merge: only service_role may execute';
  end if;

  if p_tenant_id is null then
    raise exception 'tenant_branding_merge: tenant_id is required';
  end if;

  if p_patch is null or jsonb_typeof(p_patch) is distinct from 'object' then
    raise exception 'tenant_branding_merge: patch must be a JSON object';
  end if;

  update public.tenants as t
  set branding = (coalesce(t.branding, '{}'::jsonb) - coalesce(p_remove, '{}'::text[])) || p_patch,
      updated_at = timezone('utc', now())
  where t.id = p_tenant_id
  returning t.branding into v_branding;

  if not found then
    raise exception 'tenant_not_found';
  end if;

  return v_branding;
end;
$$;

revoke all on function public.tenant_branding_merge(uuid, jsonb, text[]) from public;
revoke all on function public.tenant_branding_merge(uuid, jsonb, text[]) from anon;
revoke all on function public.tenant_branding_merge(uuid, jsonb, text[]) from authenticated;
grant execute on function public.tenant_branding_merge(uuid, jsonb, text[]) to service_role;
