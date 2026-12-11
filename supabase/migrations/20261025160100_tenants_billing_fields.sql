-- Agency dashboard DB extension (2/4): tenant billing + country_code.
-- Drops free-text country/currency/timezone after backfill. Currency/TZ = join countries.

alter table public.tenants
  add column if not exists country_code text,
  add column if not exists order_channel text,
  add column if not exists fulfillment_methods text,
  add column if not exists paid_until timestamptz,
  add column if not exists trial_days integer,
  add column if not exists plan_days integer;

-- Backfill country_code from legacy text column `country` (ISO-ish codes already in seed).
update public.tenants as t
set country_code = upper(trim(t.country))
where t.country_code is null
  and t.country is not null
  and exists (
    select 1 from public.countries as c where c.code = upper(trim(t.country))
  );

do $$
declare
  v_bad bigint;
begin
  select count(*) into v_bad
  from public.tenants as t
  where t.country_code is null
     or not exists (
       select 1 from public.countries as c where c.code = t.country_code
     );
  if v_bad > 0 then
    raise exception
      'tenants_billing_fields: % tenant(s) missing/unmapped country_code; fix data before drop',
      v_bad;
  end if;
end;
$$;

alter table public.tenants
  alter column country_code set not null;

alter table public.tenants
  drop constraint if exists tenants_country_code_fkey;

alter table public.tenants
  add constraint tenants_country_code_fkey
  foreign key (country_code) references public.countries (code);

create index if not exists tenants_country_code_idx on public.tenants (country_code);
create index if not exists tenants_paid_until_idx on public.tenants (paid_until);

-- Defaults for rows that still have nulls after backfill
update public.tenants
set
  order_channel = coalesce(order_channel, 'telegram_ops'),
  fulfillment_methods = coalesce(fulfillment_methods, 'both'),
  trial_days = coalesce(trial_days, 14)
where order_channel is null
   or fulfillment_methods is null
   or trial_days is null;

alter table public.tenants
  alter column order_channel set default 'telegram_ops',
  alter column order_channel set not null,
  alter column fulfillment_methods set default 'both',
  alter column fulfillment_methods set not null,
  alter column trial_days set default 14,
  alter column trial_days set not null;

alter table public.tenants
  drop constraint if exists tenants_order_channel_check,
  drop constraint if exists tenants_fulfillment_methods_check,
  drop constraint if exists tenants_trial_days_positive,
  drop constraint if exists tenants_plan_days_positive;

alter table public.tenants
  add constraint tenants_order_channel_check
    check (order_channel in ('telegram_ops', 'whatsapp_cloud')),
  add constraint tenants_fulfillment_methods_check
    check (fulfillment_methods in ('pickup', 'delivery', 'both')),
  add constraint tenants_trial_days_positive
    check (trial_days > 0),
  add constraint tenants_plan_days_positive
    check (plan_days is null or plan_days > 0);

comment on column public.tenants.paid_until is
  'Billing window end (UTC). NULL only for legacy seed tenants; new tenants must set paid_until (e.g. now()+trial_days).';
comment on column public.tenants.order_channel is
  'Messaging package (ADR-010). Advanced from TG-01 into this migration.';
comment on column public.tenants.country_code is
  'FK to countries. Currency and timezone are read via join, not stored on tenants.';

-- Drop legacy free-text geography columns (source of truth = countries).
alter table public.tenants drop column if exists country;
alter table public.tenants drop column if exists currency;
alter table public.tenants drop column if exists timezone;

-- Block authenticated from changing billing/ops columns even if a write policy appears later.
create or replace function public.tenants_block_client_billing_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') = 'authenticated' then
    if new.paid_until is distinct from old.paid_until
      or new.plan_days is distinct from old.plan_days
      or new.trial_days is distinct from old.trial_days
      or new.status is distinct from old.status
      or new.order_channel is distinct from old.order_channel
      or new.country_code is distinct from old.country_code
      or new.fulfillment_methods is distinct from old.fulfillment_methods
    then
      raise exception 'authenticated cannot update tenant billing/ops columns';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists tenants_block_client_billing_update on public.tenants;
create trigger tenants_block_client_billing_update
  before update on public.tenants
  for each row
  execute function public.tenants_block_client_billing_update();

revoke all on function public.tenants_block_client_billing_update() from public;
revoke all on function public.tenants_block_client_billing_update() from anon;
revoke all on function public.tenants_block_client_billing_update() from authenticated;
