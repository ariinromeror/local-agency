-- =============================================================================
-- Paso 41 (fotos en R2): replace_catalog_photo(p_tenant, p_old, p_new) cambia una URL de foto por
-- otra en los productos del negocio (la lista image_urls, y la clave de image_colors que apunta a
-- ella) y en la portada de la tienda (store_settings.portada_url) cuando coincide. Es lo que usa el
-- script de migración de fotos viejas (Supabase Storage) a R2.
--   * Una sola sentencia por tabla: atómica. Repetirla no encuentra nada y devuelve 0.
--   * image_url (la portada del producto) la recalcula el disparador de fotos: sigue siendo la primera.
--   * Cambiar la foto cuenta como «cambio sin publicar» (la tienda necesita publicarse de todos
--     modos para apuntar a las direcciones nuevas).
--   * Solo service_role.
-- Devuelve cuántos productos cambió.
-- =============================================================================

create function public.replace_catalog_photo(p_tenant uuid, p_old text, p_new text)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'replace_catalog_photo: only service_role may execute';
  end if;
  if nullif(btrim(coalesce(p_old, '')), '') is null
     or nullif(btrim(coalesce(p_new, '')), '') is null
     or p_old = p_new then
    raise exception 'replace_catalog_photo: invalid urls';
  end if;

  update public.catalog_items as ci
  set image_urls = array(
        select case when u.url = p_old then p_new else u.url end
        from unnest(ci.image_urls) with ordinality as u(url, n)
        order by u.n),
      image_colors = coalesce((
        select jsonb_object_agg(case when e.k = p_old then p_new else e.k end, e.v)
        from jsonb_each(ci.image_colors) as e(k, v)), '{}'::jsonb)
  where ci.tenant_id = p_tenant
    and p_old = any(ci.image_urls);
  get diagnostics v_count = row_count;

  update public.tenants as t
  set store_settings = jsonb_set(t.store_settings, '{portada_url}', to_jsonb(p_new))
  where t.id = p_tenant
    and t.store_settings ->> 'portada_url' = p_old;

  return v_count;
end;
$$;

revoke all on function public.replace_catalog_photo(uuid, text, text) from public, anon, authenticated;
grant execute on function public.replace_catalog_photo(uuid, text, text) to service_role;

comment on function public.replace_catalog_photo(uuid, text, text) is
  'Cambia una URL de foto por otra en los productos y la portada de un negocio (migración a R2). Solo service_role; repetirla devuelve 0.';
