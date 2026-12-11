-- Paso 2.4: mensajería (buzón, historial, cola, plantillas).
-- Retención 30 días: índice listo; job en paso 2.9. Sin seed ni funciones.

-- Buzón del webhook (payload crudo: sin políticas para clientes)
create table public.inbound_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  provider_event_id text not null,
  payload jsonb not null,
  status text not null,
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint inbound_events_tenant_provider_event_unique
    unique (tenant_id, provider_event_id)
);

create index inbound_events_tenant_id_idx on public.inbound_events (tenant_id);
create index inbound_events_tenant_status_idx on public.inbound_events (tenant_id, status);

alter table public.inbound_events enable row level security;

-- Historial mínimo (cuerpo redactado)
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  direction public.message_direction not null,
  wa_message_id text not null,
  kind text not null,
  body_redacted text,
  created_at timestamptz not null default now(),
  constraint messages_tenant_wa_message_unique unique (tenant_id, wa_message_id)
);

create index messages_tenant_id_idx on public.messages (tenant_id);
create index messages_tenant_created_at_idx on public.messages (tenant_id, created_at);

alter table public.messages enable row level security;

create policy messages_select_member
  on public.messages
  for select
  to authenticated
  using (public.is_tenant_member(tenant_id));

-- Cola de salida (categoría de coste)
create table public.outbound_messages (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  kind text not null,
  template text,
  scheduled_at timestamptz,
  status text not null,
  cost_category text not null,
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index outbound_messages_tenant_id_idx on public.outbound_messages (tenant_id);
create index outbound_messages_tenant_status_idx on public.outbound_messages (tenant_id, status);
create index outbound_messages_status_scheduled_at_idx
  on public.outbound_messages (status, scheduled_at);

alter table public.outbound_messages enable row level security;

create policy outbound_messages_select_member
  on public.outbound_messages
  for select
  to authenticated
  using (public.is_tenant_member(tenant_id));

-- Plantillas Meta
create table public.message_templates (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  name text not null,
  language text not null,
  category text not null,
  status text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint message_templates_tenant_name_language_unique
    unique (tenant_id, name, language)
);

create index message_templates_tenant_id_idx on public.message_templates (tenant_id);

alter table public.message_templates enable row level security;

create policy message_templates_select_member
  on public.message_templates
  for select
  to authenticated
  using (public.is_tenant_member(tenant_id));
