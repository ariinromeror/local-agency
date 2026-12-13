-- =============================================================================
-- Mini horeca, fase 1: «¿cuántos platos vendes al mes?» (semáforo de platos).
-- Una fila por negocio. Lectura por miembro (RLS); escritura solo owner-api (service_role).
-- =============================================================================

create table public.kitchen_settings (
  tenant_id uuid primary key references public.tenants (id) on delete cascade,
  monthly_dishes_estimate integer
    check (monthly_dishes_estimate is null or monthly_dishes_estimate between 1 and 1000000),
  updated_at timestamptz not null default now()
);

alter table public.kitchen_settings enable row level security;

create policy kitchen_settings_select_member on public.kitchen_settings
  for select to authenticated using (public.is_tenant_member(tenant_id));

-- Los privilegios por defecto ya nacen cerrados; solo se concede lectura (filtrada por RLS).
grant select on public.kitchen_settings to authenticated;

comment on table public.kitchen_settings is 'Mi Cocina: ajustes del negocio (platos al mes que estima el dueño).';
