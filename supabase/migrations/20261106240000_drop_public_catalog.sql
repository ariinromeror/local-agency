-- T41 (ADR 021 / auditoría DB-08): se retira la vista public.public_catalog.
-- Ningún código la consulta (el catálogo entra por el Google Sheet, ADR-014), tenía el literal de los
-- 5 días de gracia duplicado (DB-05) y su acceso anónimo no funcionaba: con security_invoker = true y
-- sin SELECT para anon sobre tenants/catalog_items, una consulta anónima fallaba por permisos.
-- Si algún día hace falta un catálogo público en Supabase, se diseña de nuevo y se prueba con anon.
drop view if exists public.public_catalog;
