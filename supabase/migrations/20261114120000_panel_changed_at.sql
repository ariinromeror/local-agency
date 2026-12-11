-- Semana corta del panel, bloque 4: «Tienes cambios sin publicar».
--
-- tenants.panel_changed_at guarda la hora del último cambio que la tienda mostraría: un producto
-- nuevo, editado o borrado, un stock que cruza el 0 (agotado o de nuevo disponible) o un cambio en
-- los ajustes de la tienda. owner-api lo compara con tenants.publish_started_at para decir si hay
-- cambios sin publicar. Solo se anota en negocios con catalog_source = 'panel'.
--
-- Lo que NO marca: bajar el stock de 5 a 4 (un pedido confirmado), pasar el stock de «sin control»
-- (null) a un número, ni tocar publish_started_at. Las dos funciones de los triggers no las puede
-- ejecutar nadie desde la API; las dispara la propia base.

alter table public.tenants
  add column panel_changed_at timestamptz null;

comment on column public.tenants.panel_changed_at is
  'Hora del último cambio que la tienda mostraría (productos, stock agotado, ajustes). Solo negocios con catalog_source = panel. null = sin cambios anotados.';

-- Productos ---------------------------------------------------------------------------------

create function public.catalog_items_mark_panel_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tenant uuid;
begin
  if tg_op = 'DELETE' then
    v_tenant := old.tenant_id;
  else
    v_tenant := new.tenant_id;
  end if;

  if tg_op = 'UPDATE' then
    if old.sku is not distinct from new.sku
      and old.name is not distinct from new.name
      and old.description is not distinct from new.description
      and old.price_minor is not distinct from new.price_minor
      and old.category is not distinct from new.category
      and old.options is not distinct from new.options
      and old.image_url is not distinct from new.image_url
      and old.active is not distinct from new.active
      and coalesce(old.stock = 0, false) is not distinct from coalesce(new.stock = 0, false)
    then
      return null;
    end if;
  end if;

  update public.tenants
  set panel_changed_at = now()
  where id = v_tenant and catalog_source = 'panel';

  return null;
end;
$$;

create trigger catalog_items_mark_panel_changed
  after insert or update or delete on public.catalog_items
  for each row
  execute function public.catalog_items_mark_panel_changed();

-- Ajustes de la tienda ----------------------------------------------------------------------

create function public.tenants_mark_panel_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.catalog_source = 'panel' then
    new.panel_changed_at := now();
  end if;
  return new;
end;
$$;

create trigger tenants_mark_panel_changed
  before update of store_settings on public.tenants
  for each row
  when (old.store_settings is distinct from new.store_settings)
  execute function public.tenants_mark_panel_changed();

revoke all on function public.catalog_items_mark_panel_changed() from public, anon, authenticated;
revoke all on function public.tenants_mark_panel_changed() from public, anon, authenticated;

-- Relleno: los negocios que ya están en el panel arrancan con la fecha de su último producto ---

update public.tenants t
set panel_changed_at = c.last_change
from (
  select tenant_id, max(updated_at) as last_change
  from public.catalog_items
  group by tenant_id
) c
where c.tenant_id = t.id and t.catalog_source = 'panel';
