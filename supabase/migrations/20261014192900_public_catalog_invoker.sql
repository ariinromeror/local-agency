-- Paso 2.8 (ajuste): public_catalog con security_invoker = true.
-- Mismas columnas y filtros que 20261013231856. No edita migraciones anteriores.
-- Con invoker, RLS de catalog_items/tenants aplica al llamante (anon sin GRANT
-- en tablas base no verá filas vía la vista).

drop view if exists public.public_catalog;

-- La vista lee con privilegios del invocador; RLS de las tablas base aplica.
-- No añadir columnas sin revisión.
create view public.public_catalog
with (security_invoker = true)
as
select
  ci.tenant_id,
  t.slug as tenant_slug,
  ci.sku,
  ci.name,
  ci.price_minor,
  ci.currency,
  ci.options,
  ci.image_url,
  ci.updated_at
from public.catalog_items as ci
inner join public.tenants as t
  on t.id = ci.tenant_id
where ci.active = true
  and t.status in ('trialing', 'active');

grant select on public.public_catalog to anon, authenticated;
