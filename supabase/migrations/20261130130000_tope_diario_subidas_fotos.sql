-- =============================================================================
-- Auditoría de seguridad 2026-11-19: tope diario de subidas de fotos por negocio.
-- Por qué: el cupo de fotos (catalog_photo_quota_left) solo cuenta las fotos que ya están en un
--   producto. Un dueño podía pedir URL firmadas y subir sin parar sin ponerlas en ningún
--   producto, y llenar el bucket de R2 que comparten todos los negocios.
-- Qué hace: photo_upload_days cuenta las subidas pedidas por negocio y día (UTC);
--   claim_photo_upload suma una y devuelve false si ya se llegó a p_max ese día. Es atómica
--   (una sola sentencia INSERT ... ON CONFLICT DO UPDATE ... WHERE).
-- Solo service_role (owner-api). Guarda también los últimos 7 días del negocio y borra lo viejo.
-- =============================================================================

create table public.photo_upload_days (
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  day date not null,
  requested integer not null default 0 check (requested >= 0),
  primary key (tenant_id, day)
);

alter table public.photo_upload_days enable row level security;

revoke all on public.photo_upload_days from anon, authenticated;

comment on table public.photo_upload_days is
  'Subidas de fotos pedidas por negocio y día (UTC), para el tope diario de owner-api. Solo service_role.';

create function public.claim_photo_upload(p_tenant uuid, p_max integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := (timezone('utc', now()))::date;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'claim_photo_upload: only service_role may execute';
  end if;

  if p_tenant is null or p_max is null or p_max < 1 then
    raise exception 'claim_photo_upload: tenant and a positive max are required';
  end if;

  delete from public.photo_upload_days as d
  where d.tenant_id = p_tenant and d.day < v_today - 7;

  insert into public.photo_upload_days as d (tenant_id, day, requested)
  values (p_tenant, v_today, 1)
  on conflict (tenant_id, day) do update
  set requested = d.requested + 1
  where d.requested < p_max;

  -- FOUND es true solo si se insertó o actualizó una fila.
  return found;
end;
$$;

revoke all on function public.claim_photo_upload(uuid, integer) from public, anon, authenticated;
grant execute on function public.claim_photo_upload(uuid, integer) to service_role;
