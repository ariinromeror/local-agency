-- =============================================================================
-- Paso 37 (fotos en R2): el cupo de fotos pasa a contar FOTOS DISTINTAS usadas por los productos
-- del negocio (una foto = una URL, aunque tenga tres archivos), no archivos del bucket de Supabase
-- (con R2 las fotos nuevas ya no estarían ahí). Misma firma y mismos permisos. Las fotos subidas
-- y no guardadas dejan de contar (cuestan céntimos en R2).
-- =============================================================================

create or replace function public.catalog_photo_quota_left(p_tenant uuid)
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_count integer;
  v_quota integer;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'catalog_photo_quota_left: only service_role may execute';
  end if;

  select count(distinct u.url)::integer into v_count
    from public.catalog_items as ci
    cross join lateral unnest(ci.image_urls) as u(url)
    where ci.tenant_id = p_tenant and u.url <> '';

  select t.photo_quota into v_quota from public.tenants as t where t.id = p_tenant;

  return greatest(0, coalesce(v_quota, 300) - v_count);
end;
$$;

revoke all on function public.catalog_photo_quota_left(uuid) from public, anon, authenticated;
grant execute on function public.catalog_photo_quota_left(uuid) to service_role;
