-- Paso 2.5: contadores de uso, auditoría y errores.
-- Sin PII ni tokens en detail. Sin seed ni funciones. tenant_entitlements en 2.6.

-- Contadores por periodo y métrica
create table public.usage_counters (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  period text not null,
  metric text not null,
  count integer not null default 0,
  updated_at timestamptz not null default now(),
  constraint usage_counters_count_check check (count >= 0),
  constraint usage_counters_tenant_period_metric_unique
    unique (tenant_id, period, metric)
);

create index usage_counters_tenant_id_idx on public.usage_counters (tenant_id);

alter table public.usage_counters enable row level security;

create policy usage_counters_select_member
  on public.usage_counters
  for select
  to authenticated
  using (public.is_tenant_member(tenant_id));

-- Auditoría (sin políticas: solo service role)
create table public.audit_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  actor text not null,
  action text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index audit_log_tenant_id_idx on public.audit_log (tenant_id);
create index audit_log_tenant_created_at_idx on public.audit_log (tenant_id, created_at);

alter table public.audit_log enable row level security;

-- Errores (tenant_id nullable: fallos antes de resolver tenant; sin políticas)
create table public.error_log (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references public.tenants (id) on delete set null,
  actor text,
  action text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index error_log_tenant_id_idx on public.error_log (tenant_id);
create index error_log_created_at_idx on public.error_log (created_at);

alter table public.error_log enable row level security;
