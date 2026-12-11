-- Agency dashboard DB extension (1/4): countries + subscription_plans.
-- Read: authenticated (active rows only). Write: service_role only (no client policies).

create table public.countries (
  code text primary key,
  currency text not null,
  timezone text not null,
  language text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint countries_code_len check (char_length(code) = 2),
  constraint countries_code_upper check (code = upper(code)),
  constraint countries_currency_len check (char_length(currency) = 3),
  constraint countries_currency_upper check (currency = upper(currency))
);

comment on table public.countries is
  'Agency-editable country catalog. Currency/timezone live here; tenants join by country_code.';

create table public.subscription_plans (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  days integer not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint subscription_plans_days_positive check (days > 0),
  constraint subscription_plans_name_unique unique (name)
);

comment on table public.subscription_plans is
  'Billable plan lengths in days. New plans = new rows; no code change required.';

alter table public.countries enable row level security;
alter table public.subscription_plans enable row level security;

create policy countries_select_active
  on public.countries
  for select
  to authenticated
  using (active = true);

create policy subscription_plans_select_active
  on public.subscription_plans
  for select
  to authenticated
  using (active = true);

-- No INSERT/UPDATE/DELETE policies for authenticated → denied under RLS.
-- service_role bypasses RLS in Supabase.

revoke all on table public.countries from anon;
revoke all on table public.subscription_plans from anon;
grant select on table public.countries to authenticated;
grant select on table public.subscription_plans to authenticated;

insert into public.countries (code, currency, timezone, language, active) values
  ('EC', 'USD', 'America/Guayaquil', 'es', true),
  ('CO', 'COP', 'America/Bogota', 'es', true),
  ('ES', 'EUR', 'Europe/Madrid', 'es', true),
  ('PE', 'PEN', 'America/Lima', 'es', true),
  -- VE: separate market; keep active=false until legal review (still seedable for FK tests).
  ('VE', 'USD', 'America/Caracas', 'es', false)
on conflict (code) do update set
  currency = excluded.currency,
  timezone = excluded.timezone,
  language = excluded.language,
  active = excluded.active,
  updated_at = now();

insert into public.subscription_plans (id, name, days, active) values
  ('b0000000-0000-4000-8000-000000000030', 'Plan 30 días', 30, true),
  ('b0000000-0000-4000-8000-000000000060', 'Plan 60 días', 60, true),
  ('b0000000-0000-4000-8000-000000000090', 'Plan 90 días', 90, true),
  ('b0000000-0000-4000-8000-000000000120', 'Plan 120 días', 120, true)
on conflict (name) do update set
  days = excluded.days,
  active = excluded.active,
  updated_at = now();
