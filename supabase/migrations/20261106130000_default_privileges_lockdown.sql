-- Auditoría DB-03: cerrar los privilegios por defecto de los objetos NUEVOS de public.
--
-- Supabase concede por defecto privilegios amplios a anon y authenticated sobre toda
-- tabla, función y secuencia que se cree en public. Hasta ahora cada migración tenía que
-- acordarse de revocarlos (analytics_page_views y schema_migrations se olvidaron durante
-- días). Desde esta migración lo nuevo nace cerrado y cada objeto concede explícitamente
-- solo lo que necesita (como ya hacen las migraciones existentes).
--
-- service_role no se toca: el backend (agency-api, n8n) sigue accediendo a lo nuevo.
-- Los default privileges valen para objetos creados por el rol que ejecuta la migración
-- (postgres en Supabase); los que cree supabase_admin no se ven afectados.

alter default privileges in schema public
  revoke all on tables from anon, authenticated;

alter default privileges in schema public
  revoke all on sequences from anon, authenticated;

alter default privileges in schema public
  revoke all on functions from anon, authenticated;

-- Las funciones nuevas además reciben EXECUTE para PUBLIC (al que pertenecen anon y
-- authenticated). Esa concesión es global, no por esquema, así que se quita sin IN SCHEMA:
-- afecta a las funciones que cree este rol en cualquier esquema; ninguna migración depende
-- de ese EXECUTE implícito (todas revocan o conceden de forma explícita).
alter default privileges
  revoke execute on functions from public;
