-- Migración de permisos (BUG-005): quita SELECT de authenticated sobre tablas internas.
-- Solo permisos; no edita ni reescribe migraciones ya aplicadas.

revoke select on
  public.inbound_events,
  public.audit_log,
  public.error_log
  from authenticated;
