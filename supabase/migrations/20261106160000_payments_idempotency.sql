-- Auditoría V-06 / DB-04: registrar un cobro dos veces (doble clic) sumaba los días dos veces,
-- y paid_at aceptaba cualquier fecha futura (un error de tecleo daba años de servicio gratis).
--
--  * payments.idempotency_key: única por negocio. Si register_tenant_payment recibe una clave
--    que ya existe para ese negocio, devuelve el pago existente SIN sumar días otra vez.
--  * p_paid_at no puede estar más de 2 días en el futuro.
--
-- La función antigua de 5 parámetros se sustituye por una de 6 con p_idempotency_key por
-- defecto null: las llamadas anteriores (sin clave) siguen funcionando igual, y no queda un
-- segundo "overload" que provoque llamadas ambiguas.

alter table public.payments
  add column if not exists idempotency_key text;

alter table public.payments
  add constraint payments_idempotency_key_len
    check (idempotency_key is null or char_length(idempotency_key) between 1 and 100);

-- NULL no choca con NULL: los cobros sin clave no se bloquean entre sí.
alter table public.payments
  add constraint payments_tenant_idempotency_key_unique
    unique (tenant_id, idempotency_key);

comment on column public.payments.idempotency_key is
  'Clave que genera el CRM al abrir el formulario de cobro; evita registrar dos veces el mismo cobro.';

drop function public.register_tenant_payment(uuid, uuid, timestamptz, text, uuid);

create function public.register_tenant_payment(
  p_tenant_id uuid,
  p_plan_id uuid,
  p_paid_at timestamptz,
  p_reference text,
  p_recorded_by uuid,
  p_idempotency_key text default null
)
returns public.payments
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_days integer;
  v_before timestamptz;
  v_status public.tenant_status;
  v_base timestamptz;
  v_after timestamptz;
  v_key text;
  v_row public.payments;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'register_tenant_payment: only service_role may execute';
  end if;

  if p_tenant_id is null or p_plan_id is null or p_paid_at is null or p_recorded_by is null then
    raise exception 'register_tenant_payment: tenant_id, plan_id, paid_at, recorded_by are required';
  end if;

  if p_paid_at > now() + interval '2 days' then
    raise exception 'register_tenant_payment: paid_at in the future';
  end if;

  -- Bloquea el negocio ANTES de mirar la clave: dos llamadas simultáneas con la misma clave
  -- se serializan aquí y la segunda ve el pago ya confirmado de la primera.
  select t.paid_until, t.status
  into v_before, v_status
  from public.tenants as t
  where t.id = p_tenant_id
  for update;

  if not found then
    raise exception 'register_tenant_payment: tenant not found';
  end if;

  v_key := nullif(btrim(coalesce(p_idempotency_key, '')), '');
  if v_key is not null then
    select p.*
    into v_row
    from public.payments as p
    where p.tenant_id = p_tenant_id
      and p.idempotency_key = v_key;
    if found then
      return v_row;
    end if;
  end if;

  select sp.days
  into v_days
  from public.subscription_plans as sp
  where sp.id = p_plan_id
    and sp.active = true;

  if not found or v_days is null or v_days <= 0 then
    raise exception 'register_tenant_payment: plan not found or inactive';
  end if;

  -- base = greatest(coalesce(paid_until, paid_at), paid_at)
  v_base := greatest(coalesce(v_before, p_paid_at), p_paid_at);
  v_after := v_base + make_interval(days => v_days);

  insert into public.payments (
    tenant_id,
    paid_at,
    plan_id,
    days_added,
    paid_until_before,
    paid_until_after,
    reference,
    recorded_by,
    idempotency_key
  ) values (
    p_tenant_id,
    p_paid_at,
    p_plan_id,
    v_days,
    v_before,
    v_after,
    nullif(trim(coalesce(p_reference, '')), ''),
    p_recorded_by,
    v_key
  )
  returning * into v_row;

  update public.tenants as t
  set
    paid_until = v_after,
    plan_days = v_days,
    status = case
      when t.status = 'trialing'::public.tenant_status then 'active'::public.tenant_status
      else t.status
    end,
    updated_at = timezone('utc', now())
  where t.id = p_tenant_id;

  return v_row;
end;
$$;

revoke all on function public.register_tenant_payment(uuid, uuid, timestamptz, text, uuid, text)
  from public;
revoke all on function public.register_tenant_payment(uuid, uuid, timestamptz, text, uuid, text)
  from anon;
revoke all on function public.register_tenant_payment(uuid, uuid, timestamptz, text, uuid, text)
  from authenticated;
grant execute on function public.register_tenant_payment(uuid, uuid, timestamptz, text, uuid, text)
  to service_role;
