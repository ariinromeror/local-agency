-- B4 (M3): los negocios nuevos nacen en modo panel.
--
-- tenants.catalog_source pasa a valer 'panel' por defecto (antes 'sheet'). No cambia ninguna fila
-- existente ni el check: 'sheet' sigue permitido para los negocios viejos hasta B10, que lo quita.
-- Pruebas: supabase/tests/catalog_source_default.sql (CD1 a CD4) y OP15 de owner_panel.sql.
--
-- Orden de despliegue (regla de dos tiempos): primero se despliegan agency-api y el CRM de B4
-- (ya no piden Sheet a un negocio del panel y lo publican con tenant_id); después se aplica esta
-- migración. Si se aplicara antes, el CRM viejo bloquearía «Publicar» a los negocios nuevos.

alter table public.tenants
  alter column catalog_source set default 'panel';

comment on column public.tenants.catalog_source is
  'De dónde sale el catálogo de la tienda: ''panel'' (por defecto; el dueño o el CRM lo editan en la base) o ''sheet'' (Google Sheet, solo negocios viejos hasta B10).';
