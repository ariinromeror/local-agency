-- Auditoría DB-05: los 5 días de gracia de cobro estaban escritos a mano en tres sitios
-- (tenant_entitlements, la vista public_catalog y el valor por defecto de agency-api), y si
-- se cambiaba uno los demás discrepaban. Ahora salen de UNA función, public.billing_grace_days():
--   * tenant_entitlements la usa (esta migración); tenants_with_entitlements, que llama a
--     tenant_entitlements, hereda el valor;
--   * agency-api deja de suponer un valor y usa el que devuelve la base de datos;
--   * la vista public_catalog (que también tiene el literal) se retira en T41 (ADR 021).
-- Para cambiar la gracia: redefinir esta función en una migración nueva.
--
-- La definición de tenant_entitlements es la de 20261025160300 con UN solo cambio:
-- v_grace_days sale de billing_grace_days() en lugar de ser un literal.

create function public.billing_grace_days()
returns integer
language sql
immutable
as $$ select 5 $$;

revoke all on function public.billing_grace_days() from public;
revoke all on function public.billing_grace_days() from anon;
revoke all on function public.billing_grace_days() from authenticated;
grant execute on function public.billing_grace_days() to service_role;

create or replace function public.tenant_entitlements(p_tenant_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_role text;
  v_status public.tenant_status;
  v_paid_until timestamptz;
  v_plan_days integer;
  v_order_channel text;
  v_period text;
  v_usage jsonb;
  v_enabled boolean;
  v_effective public.tenant_status;
  v_now timestamptz;
  v_grace_days integer := public.billing_grace_days();
begin
  v_role := coalesce(auth.role(), '');
  v_now := timezone('utc', now());

  if v_role = 'authenticated' then
    if not public.is_tenant_member(p_tenant_id) then
      return null;
    end if;
  elsif v_role is distinct from 'service_role' then
    return null;
  end if;

  select
    t.status,
    t.paid_until,
    t.plan_days,
    t.order_channel
  into
    v_status,
    v_paid_until,
    v_plan_days,
    v_order_channel
  from public.tenants as t
  where t.id = p_tenant_id;

  if not found then
    return null;
  end if;

  -- Manual pause/cancel always wins.
  if v_status in ('paused'::public.tenant_status, 'canceled'::public.tenant_status) then
    v_enabled := false;
    v_effective := v_status;
  elsif v_status in ('trialing'::public.tenant_status, 'active'::public.tenant_status) then
    -- Legacy seed: paid_until NULL stays enabled (documented exception).
    if v_paid_until is null then
      v_enabled := true;
      v_effective := v_status;
    elsif v_now <= (v_paid_until + make_interval(days => v_grace_days)) then
      v_enabled := true;
      v_effective := v_status;
    else
      -- Past grace: effective paused without mutating tenants.status.
      v_enabled := false;
      v_effective := 'paused'::public.tenant_status;
    end if;
  else
    v_enabled := false;
    v_effective := v_status;
  end if;

  v_period := to_char(v_now, 'YYYY-MM');

  select coalesce(jsonb_object_agg(uc.metric, uc.count), '{}'::jsonb)
  into v_usage
  from public.usage_counters as uc
  where uc.tenant_id = p_tenant_id
    and uc.period = v_period;

  return jsonb_build_object(
    'status', v_status,
    'effective_status', v_effective,
    'messaging_enabled', v_enabled,
    'web_rebuild_enabled', v_enabled,
    'ai_enabled', false,
    'period', v_period,
    'order_channel', v_order_channel,
    'paid_until', to_jsonb(v_paid_until),
    'plan_days', to_jsonb(v_plan_days),
    'grace_days', v_grace_days,
    'limits', jsonb_build_object(
      'outbound_messages', 1000,
      'ai_calls', 0
    ),
    'usage', v_usage
  );
end;
$function$;


revoke all on function public.tenant_entitlements(uuid) from public;
revoke all on function public.tenant_entitlements(uuid) from anon;
grant execute on function public.tenant_entitlements(uuid) to authenticated;
grant execute on function public.tenant_entitlements(uuid) to service_role;
