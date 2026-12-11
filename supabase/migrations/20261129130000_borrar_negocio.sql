-- =============================================================================
-- Propósito: borrar un negocio entero desde el CRM (paso 30).
--   tenant_delete_summary(p_tenant): lo que se perdería, en números (para la confirmación).
--   tenant_delete_check(p_tenant, p_confirm): comprueba sin borrar nada. Lanza
--     tenant_not_found, tenant_protected (demo-*, prueba-a, prueba-b: las usan las pruebas de
--     aislamiento), tenant_not_paused o confirm_mismatch (el nombre debe ser EXACTO).
--   delete_tenant(p_tenant, p_confirm): repite la comprobación, deja una línea «tenant_deleted»
--     en audit_log y borra el negocio; todo lo suyo se va en cascada.
-- audit_log guardaba el negocio con «on delete cascade»: borrar un negocio se llevaba también
-- su historial. Aquí pasa a «on delete set null» (el registro se conserva con el negocio en
-- blanco; el código y el nombre quedan en `detail`).
-- Solo service_role. No toca nada de lo ya aplicado.
-- =============================================================================

alter table public.audit_log alter column tenant_id drop not null;
alter table public.audit_log drop constraint audit_log_tenant_id_fkey;
alter table public.audit_log
  add constraint audit_log_tenant_id_fkey
  foreign key (tenant_id) references public.tenants (id) on delete set null;

create function public.tenant_delete_summary(p_tenant uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name   text;
  v_slug   text;
  v_status public.tenant_status;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'tenant_delete_summary: only service_role may execute';
  end if;
  select name, slug, status into v_name, v_slug, v_status
    from public.tenants where id = p_tenant;
  if not found then
    raise exception 'tenant_not_found';
  end if;
  return jsonb_build_object(
    'name', v_name,
    'slug', v_slug,
    'status', v_status::text,
    'products', (select count(*) from public.catalog_items where tenant_id = p_tenant),
    'photos', (select count(distinct u)
                 from public.catalog_items c, unnest(c.image_urls) as u
                where c.tenant_id = p_tenant),
    'orders', (select count(*) from public.orders where tenant_id = p_tenant),
    'payments', (select count(*) from public.payments where tenant_id = p_tenant));
end;
$$;

create function public.tenant_delete_check(p_tenant uuid, p_confirm text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name   text;
  v_slug   text;
  v_status public.tenant_status;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'tenant_delete_check: only service_role may execute';
  end if;
  select name, slug, status into v_name, v_slug, v_status
    from public.tenants where id = p_tenant;
  if not found then
    raise exception 'tenant_not_found';
  end if;
  if v_slug like 'demo-%' or v_slug in ('prueba-a', 'prueba-b') then
    raise exception 'tenant_protected';
  end if;
  if v_status is distinct from 'paused'::public.tenant_status then
    raise exception 'tenant_not_paused';
  end if;
  if p_confirm is distinct from v_name then
    raise exception 'confirm_mismatch';
  end if;
end;
$$;

create function public.delete_tenant(p_tenant uuid, p_confirm text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text;
  v_slug text;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'delete_tenant: only service_role may execute';
  end if;
  -- Se bloquea la fila para que nadie lo reactive mientras se comprueba y se borra.
  perform 1 from public.tenants where id = p_tenant for update;
  perform public.tenant_delete_check(p_tenant, p_confirm);

  select name, slug into v_name, v_slug from public.tenants where id = p_tenant;
  insert into public.audit_log (tenant_id, actor, action, detail)
  values (p_tenant, 'crm', 'tenant_deleted',
          jsonb_build_object('slug', v_slug, 'name', v_name));
  delete from public.tenants where id = p_tenant;
  return jsonb_build_object('deleted', true, 'slug', v_slug, 'name', v_name);
end;
$$;

revoke all on function public.tenant_delete_summary(uuid) from public, anon, authenticated;
revoke all on function public.tenant_delete_check(uuid, text) from public, anon, authenticated;
revoke all on function public.delete_tenant(uuid, text) from public, anon, authenticated;
grant execute on function public.tenant_delete_summary(uuid) to service_role;
grant execute on function public.tenant_delete_check(uuid, text) to service_role;
grant execute on function public.delete_tenant(uuid, text) to service_role;
