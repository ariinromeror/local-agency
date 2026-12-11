-- Migración base (paso 2.1): extensiones, enums y tablas raíz de tenant.
-- RLS activado; políticas en el paso 2.2. Sin seed ni funciones.

-- Extensiones
create extension if not exists pgcrypto with schema extensions;

-- Enums
create type public.tenant_status as enum (
  'trialing',
  'active',
  'paused',
  'canceled'
);

create type public.order_status as enum (
  'recibido',
  'confirmado',
  'pagado',
  'entregado'
);

create type public.message_direction as enum (
  'inbound',
  'outbound'
);

-- Tenants (un registro por negocio)
create table public.tenants (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  name text not null,
  country text not null,
  currency text not null,
  timezone text not null,
  status public.tenant_status not null default 'trialing',
  branding jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tenants_slug_unique unique (slug)
);

create index tenants_status_idx on public.tenants (status);

alter table public.tenants enable row level security;

-- Miembros del tenant (acceso interno)
create table public.tenant_members (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null,
  created_at timestamptz not null default now(),
  constraint tenant_members_tenant_user_unique unique (tenant_id, user_id)
);

create index tenant_members_tenant_id_idx on public.tenant_members (tenant_id);
create index tenant_members_user_id_idx on public.tenant_members (user_id);

alter table public.tenant_members enable row level security;

-- Integraciones (sin secretos; solo ids externos)
create table public.tenant_integrations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  kind text not null,
  external_id text not null,
  status text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tenant_integrations_kind_check check (kind in ('whatsapp', 'sheet')),
  constraint tenant_integrations_tenant_kind_unique unique (tenant_id, kind)
);

create index tenant_integrations_tenant_id_idx on public.tenant_integrations (tenant_id);
create index tenant_integrations_external_id_idx on public.tenant_integrations (external_id);

alter table public.tenant_integrations enable row level security;
