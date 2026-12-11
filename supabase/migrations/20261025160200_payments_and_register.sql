-- Agency dashboard DB extension (3/4): payments + register_tenant_payment.

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  paid_at timestamptz not null,
  plan_id uuid not null references public.subscription_plans (id),
  days_added integer not null,
  paid_until_before timestamptz,
  paid_until_after timestamptz not null,
  reference text,
  recorded_by uuid not null references auth.users (id),
  created_at timestamptz not null default now(),
  constraint payments_days_added_positive check (days_added > 0)
);

comment on table public.payments is
  'Manual transfer payment ledger. No bank accounts, amounts, or receipts.';
comment on column public.payments.reference is
  'Optional free-text reference (e.g. transfer memo). Never store IBAN/account numbers.';

create index payments_tenant_id_idx on public.payments (tenant_id);
create index payments_paid_at_idx on public.payments (paid_at);

alter table public.payments enable row level security;

create policy payments_select_member
  on public.payments
  for select
  to authenticated
  using (public.is_tenant_member(tenant_id));

-- No write policies for authenticated.

revoke all on table public.payments from anon;
grant select on table public.payments to authenticated;

create or replace function public.register_tenant_payment(
  p_tenant_id uuid,
  p_plan_id uuid,
  p_paid_at timestamptz,
  p_reference text,
  p_recorded_by uuid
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
  v_row public.payments;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'register_tenant_payment: only service_role may execute';
  end if;

  if p_tenant_id is null or p_plan_id is null or p_paid_at is null or p_recorded_by is null then
    raise exception 'register_tenant_payment: tenant_id, plan_id, paid_at, recorded_by are required';
  end if;

  select sp.days
  into v_days
  from public.subscription_plans as sp
  where sp.id = p_plan_id
    and sp.active = true;

  if not found or v_days is null or v_days <= 0 then
    raise exception 'register_tenant_payment: plan not found or inactive';
  end if;

  select t.paid_until, t.status
  into v_before, v_status
  from public.tenants as t
  where t.id = p_tenant_id
  for update;

  if not found then
    raise exception 'register_tenant_payment: tenant not found';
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
    recorded_by
  ) values (
    p_tenant_id,
    p_paid_at,
    p_plan_id,
    v_days,
    v_before,
    v_after,
    nullif(trim(coalesce(p_reference, '')), ''),
    p_recorded_by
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

revoke all on function public.register_tenant_payment(uuid, uuid, timestamptz, text, uuid)
  from public;
revoke all on function public.register_tenant_payment(uuid, uuid, timestamptz, text, uuid)
  from anon;
revoke all on function public.register_tenant_payment(uuid, uuid, timestamptz, text, uuid)
  from authenticated;
grant execute on function public.register_tenant_payment(uuid, uuid, timestamptz, text, uuid)
  to service_role;
