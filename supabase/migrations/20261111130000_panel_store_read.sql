-- Corte 2 del panel, Task 5: la tienda y el servicio de pedidos leen el catálogo del panel.
--   * store_for_origin() devuelve también tenants.catalog_source ('sheet' o 'panel'), para que el
--     servicio de pedidos sepa de dónde leer el catálogo de cada web. Se recrea (cambia el tipo de
--     lo que devuelve); mismos permisos que antes: solo service_role.
--   * panel_store_catalog(p_tenant_id) devuelve los productos ACTIVOS de un negocio con
--     catalog_source = 'panel'. La lee el build de la tienda con la clave pública (anon), sin
--     ningún secreto: solo expone lo que la tienda ya muestra (nombre, precio, foto, cantidad).
--     Un negocio en 'sheet' no devuelve nada.

drop function public.store_for_origin(text);

create function public.store_for_origin(p_origin text)
returns table (
  tenant_id uuid,
  name text,
  currency text,
  sheet_id text,
  telegram_chat_id text,
  site_url text,
  catalog_source text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'store_for_origin: only service_role may execute';
  end if;

  return query
  select
    t.id,
    t.name,
    c.currency,
    (select i.external_id from public.tenant_integrations as i
      where i.tenant_id = t.id and i.kind = 'sheet'),
    (select i.external_id from public.tenant_integrations as i
      where i.tenant_id = t.id and i.kind = 'telegram'),
    s.external_id,
    t.catalog_source
  from public.tenant_integrations as s
  join public.tenants as t on t.id = s.tenant_id
  join public.countries as c on c.code = t.country_code
  where s.kind = 'site' and s.external_id = p_origin;
end;
$$;

revoke all on function public.store_for_origin(text) from public, anon, authenticated;
grant execute on function public.store_for_origin(text) to service_role;

comment on function public.store_for_origin(text) is
  'La tienda a la que pertenece una web (Origin): negocio, moneda, Sheet, Telegram y origen del catálogo (sheet o panel). Solo service_role.';

create function public.panel_store_catalog(p_tenant_id uuid)
returns table (
  sku text,
  name text,
  description text,
  price_minor integer,
  currency text,
  category text,
  options jsonb,
  image_url text,
  stock integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select i.sku, i.name, i.description, i.price_minor, i.currency, i.category,
         i.options, i.image_url, i.stock
  from public.catalog_items as i
  join public.tenants as t on t.id = i.tenant_id
  where i.tenant_id = p_tenant_id
    and t.catalog_source = 'panel'
    and i.active
  order by i.sku;
$$;

revoke all on function public.panel_store_catalog(uuid) from public;
grant execute on function public.panel_store_catalog(uuid) to anon, authenticated, service_role;

comment on function public.panel_store_catalog(uuid) is
  'Productos activos de un negocio con catálogo en el panel, para el build de la tienda (clave pública). No devuelve nada si el negocio sigue en Sheet.';
