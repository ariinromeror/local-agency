-- Hallazgo de la suite supabase/tests/rls_guard.sql (T27, regla RG2): las tablas creadas DESPUÉS de
-- 20261014175819_grants_fix_2_6 (payments, countries, subscription_plans, analytics_page_views...)
-- conservaban los privilegios de escritura que Supabase concede por defecto a `authenticated`.
-- Sus migraciones solo revocaron a `anon` y concedieron SELECT; solo RLS (sin políticas de
-- escritura) impedía escribir. Una política permisiva futura las habría abierto.
--
-- Mismo patrón que 20261014175819, ahora para todas las tablas actuales. SELECT no se toca (cada
-- tabla ya concede lo que necesita). service_role no se toca: el backend escribe con esa clave.
-- Las tablas NUEVAS ya nacen cerradas desde 20261106130000 (default privileges).

revoke insert, update, delete, truncate, references, trigger
  on all tables in schema public
  from authenticated;

revoke insert, update, delete, truncate, references, trigger
  on all tables in schema public
  from anon;
