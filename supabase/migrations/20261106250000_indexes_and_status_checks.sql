-- T42 (auditoría DB-09; alcance acotado por ADR 021: solo las tablas en uso).
-- 1) Índices para las claves foráneas de payments: sin ellos, borrar un plan o un usuario, o consultar
--    cobros por plan/operador, recorre la tabla entera cuando crezca.
-- 2) tenant_integrations.status solo admite estados conocidos. El código escribe 'active'
--    (set_tenant_integration); los demás quedan reservados para estados de la integración.
-- orders.status ya es un enum (order_status) y orders ya tiene índice (tenant_id, status).
-- Las tablas de mensajería (inbound_events, outbound_messages) siguen sin uso y no se tocan.

create index if not exists payments_plan_id_idx on public.payments (plan_id);
create index if not exists payments_recorded_by_idx on public.payments (recorded_by);

-- Si ya hay filas con un estado fuera de la lista, se detiene antes de tocar nada y las nombra.
do $$
declare
  v_bad text;
begin
  select string_agg(distinct status, ', ')
  into v_bad
  from public.tenant_integrations
  where status not in ('pending', 'active', 'error', 'disabled');

  if v_bad is not null then
    raise exception 'tenant_integrations.status con valores no permitidos: %. Corrígelos antes de migrar.', v_bad;
  end if;
end;
$$;

alter table public.tenant_integrations
  add constraint tenant_integrations_status_check
  check (status in ('pending', 'active', 'error', 'disabled'));

comment on column public.tenant_integrations.status is
  'pending = configurada pero sin verificar; active = en uso; error = falla la última comprobación; disabled = apagada a mano.';
