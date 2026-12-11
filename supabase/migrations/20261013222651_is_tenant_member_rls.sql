-- Paso 2.2: is_tenant_member (security definer) y políticas SELECT en tablas del 2.1.
-- Sin escrituras para clientes. Sin seed. No se desactiva RLS.

-- Función de membresía
create or replace function public.is_tenant_member(p_tenant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.tenant_members as tm
    where tm.tenant_id = p_tenant_id
      and tm.user_id = auth.uid()
  );
$$;

revoke all on function public.is_tenant_member(uuid) from public;
revoke all on function public.is_tenant_member(uuid) from anon;
grant execute on function public.is_tenant_member(uuid) to authenticated;

-- tenants: solo SELECT de miembros
create policy tenants_select_member
  on public.tenants
  for select
  to authenticated
  using (public.is_tenant_member(id));

-- tenant_members: solo SELECT de miembros del mismo tenant
create policy tenant_members_select_member
  on public.tenant_members
  for select
  to authenticated
  using (public.is_tenant_member(tenant_id));

-- tenant_integrations: solo SELECT de miembros del mismo tenant
create policy tenant_integrations_select_member
  on public.tenant_integrations
  for select
  to authenticated
  using (public.is_tenant_member(tenant_id));
