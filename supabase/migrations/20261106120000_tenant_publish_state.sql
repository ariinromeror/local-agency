-- Publicar tienda desde el CRM: estado de publicación por negocio.
-- Solo service_role (agency-api). Sin políticas RLS: anon/authenticated no ven nada.
create table public.tenant_publish_state (
  tenant_id uuid primary key references public.tenants (id) on delete cascade,
  state jsonb not null,
  pending_count integer not null default 0,
  run_status text,
  checked_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.tenant_publish_state enable row level security;

revoke all on public.tenant_publish_state from anon, authenticated;

comment on table public.tenant_publish_state is
  'Instantánea publicada, cambios pendientes y última ejecución de publicación por negocio. Solo service_role.';
