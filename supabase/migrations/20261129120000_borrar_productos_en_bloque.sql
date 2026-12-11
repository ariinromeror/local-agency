-- =============================================================================
-- Propósito: borrar productos en bloque desde el CRM (paso 28).
--   delete_catalog_items(p_tenant, p_skus): hasta 200 SKU de un negocio en una sola operación.
--   Misma regla que delete_catalog_item: un producto con pedidos NO se borra, se oculta y
--   conserva sus fotos. Devuelve el estado de cada SKU y las fotos que ya nadie usa.
-- Solo service_role. No toca nada de lo ya aplicado.
-- =============================================================================

create function public.delete_catalog_items(p_tenant uuid, p_skus text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sku     text;
  v_urls    text[];
  v_results jsonb := '[]'::jsonb;
  v_cand    text[] := '{}';
  v_removed jsonb;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'delete_catalog_items: only service_role may execute';
  end if;
  if p_skus is null or coalesce(array_length(p_skus, 1), 0) = 0 then
    raise exception 'delete_catalog_items: empty list';
  end if;
  if array_length(p_skus, 1) > 200 then
    raise exception 'delete_catalog_items: too many skus';
  end if;

  for v_sku in select distinct s from unnest(p_skus) as s loop
    select image_urls into v_urls
      from public.catalog_items
      where tenant_id = p_tenant and sku = v_sku
      for update;
    if not found then
      v_results := v_results || jsonb_build_object('sku', v_sku, 'status', 'not_found');
    elsif exists (select 1 from public.order_items where tenant_id = p_tenant and sku = v_sku) then
      update public.catalog_items
        set active = false, updated_at = clock_timestamp()
        where tenant_id = p_tenant and sku = v_sku;
      v_results := v_results || jsonb_build_object('sku', v_sku, 'status', 'archived');
    else
      delete from public.catalog_items where tenant_id = p_tenant and sku = v_sku;
      v_cand := v_cand || coalesce(v_urls, '{}');
      v_results := v_results || jsonb_build_object('sku', v_sku, 'status', 'deleted');
    end if;
  end loop;

  -- Fotos de lo borrado que ningún producto restante (ni los ocultos) usa.
  select coalesce(jsonb_agg(u), '[]'::jsonb) into v_removed
    from (select distinct u from unnest(v_cand) as u) as d
    where not exists (
      select 1 from public.catalog_items o where o.tenant_id = p_tenant and d.u = any(o.image_urls));

  return jsonb_build_object('results', v_results, 'removed_image_urls', v_removed);
end;
$$;

revoke all on function public.delete_catalog_items(uuid, text[]) from public, anon, authenticated;
grant execute on function public.delete_catalog_items(uuid, text[]) to service_role;
