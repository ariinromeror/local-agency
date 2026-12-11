-- =============================================================================
-- B0 (M3): replace_tenant_owner(p_tenant, p_email)
-- Qué hace: cambia el dueño de un negocio. Quita a los dueños actuales y enlaza el correo nuevo
--   en una sola transacción. Devuelve 'replaced' (había otro dueño y se quitó), 'linked' (el
--   negocio no tenía dueño) o 'already_linked' (ese correo ya era el único dueño).
-- Por qué existe: link_tenant_owner añade un dueño pero no quita al anterior, y
--   tenant_owner_email muestra el más antiguo: sin esta función el dueño viejo seguía entrando.
-- La cuenta de Auth del dueño anterior NO se borra (puede ligarse a otro negocio).
-- Solo service_role (lanza 'replace_tenant_owner: only service_role may execute' a otros roles).
-- Concurrencia: bloqueo por negocio y luego por usuario (misma llave que link_tenant_owner),
--   siempre en ese orden para no trabarse.
-- =============================================================================

create function public.replace_tenant_owner(p_tenant uuid, p_email text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_email text := lower(btrim(p_email));
  v_removed integer;
  v_inserted boolean := false;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'replace_tenant_owner: only service_role may execute';
  end if;

  if p_tenant is null or v_email is null or v_email = '' then
    raise exception 'replace_tenant_owner: tenant and email are required';
  end if;

  if not exists (select 1 from public.tenants as t where t.id = p_tenant) then
    raise exception 'replace_tenant_owner: tenant not found';
  end if;

  select u.id
  into v_user
  from auth.users as u
  where lower(btrim(u.email)) = v_email
  order by u.created_at, u.id
  limit 1;

  if v_user is null then
    raise exception 'replace_tenant_owner: user not found';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('replace_tenant_owner:' || p_tenant::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('link_tenant_owner:' || v_user::text, 0));

  if exists (
    select 1 from public.tenant_members as m
    where m.user_id = v_user and m.tenant_id <> p_tenant
  ) then
    raise exception 'replace_tenant_owner: email in use';
  end if;

  delete from public.tenant_members as m
  where m.tenant_id = p_tenant and m.role = 'owner' and m.user_id <> v_user;
  get diagnostics v_removed = row_count;

  if not exists (
    select 1 from public.tenant_members as m
    where m.tenant_id = p_tenant and m.user_id = v_user
  ) then
    insert into public.tenant_members (tenant_id, user_id, role)
    values (p_tenant, v_user, 'owner');
    v_inserted := true;
  end if;

  if v_removed > 0 then
    return 'replaced';
  elsif v_inserted then
    return 'linked';
  end if;
  return 'already_linked';
end;
$$;

revoke all on function public.replace_tenant_owner(uuid, text) from public, anon, authenticated;
grant execute on function public.replace_tenant_owner(uuid, text) to service_role;
