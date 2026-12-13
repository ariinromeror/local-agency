-- Mi Cocina, fase 6: el CRM muestra «Entró por última vez». owner-api apunta la hora cuando el dueño
-- entra al panel (como mucho una vez por hora). La escribe solo service_role; el CRM la lee con la
-- misma llave. No cambia permisos ni políticas de tenant_members.

alter table public.tenant_members
  add column if not exists last_seen_at timestamptz null;

create or replace function public.touch_owner_last_seen(p_user uuid, p_tenant uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows integer;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'touch_owner_last_seen: only service_role may execute';
  end if;

  update public.tenant_members
     set last_seen_at = now()
   where user_id = p_user
     and tenant_id = p_tenant;
  get diagnostics v_rows = row_count;
  return v_rows > 0;
end;
$$;

revoke all on function public.touch_owner_last_seen(uuid, uuid) from public;
revoke all on function public.touch_owner_last_seen(uuid, uuid) from anon;
revoke all on function public.touch_owner_last_seen(uuid, uuid) from authenticated;
grant execute on function public.touch_owner_last_seen(uuid, uuid) to service_role;
