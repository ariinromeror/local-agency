-- =============================================================================
-- Mini horeca, fase 2: reservas del restaurante.
-- Lectura por miembro (RLS); escritura solo owner-api (service_role) con funciones.
-- Una reserva nueva desde el panel nace «confirmada»; desde la web, «pendiente».
-- =============================================================================

create table public.kitchen_reservations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  name text not null check (length(name) between 1 and 80),
  phone text not null check (length(phone) between 6 and 20),
  day date not null,
  time text not null check (time ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  people integer not null check (people between 1 and 50),
  status text not null default 'pendiente'
    check (status in ('pendiente', 'confirmada', 'llego', 'cancelada')),
  note text check (note is null or length(note) <= 200),
  source text not null default 'panel' check (source in ('panel', 'web')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, id)
);

create index kitchen_reservations_tenant_day_idx
  on public.kitchen_reservations (tenant_id, day, time);

alter table public.kitchen_reservations enable row level security;

create policy kitchen_reservations_select_member on public.kitchen_reservations
  for select to authenticated using (public.is_tenant_member(tenant_id));

grant select on public.kitchen_reservations to authenticated;

comment on table public.kitchen_reservations is 'Mi Cocina: reservas del restaurante (panel o web).';

-- Crea (p_id null) o edita una reserva. Editar no cambia su estado ni su origen.
create function public.save_kitchen_reservation(
  p_tenant uuid,
  p_id uuid,
  p_name text,
  p_phone text,
  p_day date,
  p_time text,
  p_people integer,
  p_note text,
  p_source text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'save_kitchen_reservation: only service_role may execute';
  end if;

  if p_id is null then
    insert into public.kitchen_reservations
      (tenant_id, name, phone, day, time, people, status, note, source)
    values
      (p_tenant, p_name, p_phone, p_day, p_time, p_people,
       case when p_source = 'web' then 'pendiente' else 'confirmada' end,
       p_note, coalesce(p_source, 'panel'))
    returning id into v_id;
  else
    update public.kitchen_reservations
       set name = p_name, phone = p_phone, day = p_day, time = p_time,
           people = p_people, note = p_note, updated_at = now()
     where tenant_id = p_tenant and id = p_id
    returning id into v_id;
    if v_id is null then
      return jsonb_build_object('status', 'not_found');
    end if;
  end if;
  return jsonb_build_object('status', 'saved', 'id', v_id);
end;
$$;

revoke all on function public.save_kitchen_reservation(uuid, uuid, text, text, date, text, integer, text, text) from public, anon, authenticated;
grant execute on function public.save_kitchen_reservation(uuid, uuid, text, text, date, text, integer, text, text) to service_role;

-- Cambia el estado: pendiente, confirmada, llego o cancelada.
create function public.set_kitchen_reservation_status(p_tenant uuid, p_id uuid, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'set_kitchen_reservation_status: only service_role may execute';
  end if;
  update public.kitchen_reservations
     set status = p_status, updated_at = now()
   where tenant_id = p_tenant and id = p_id
  returning id into v_id;
  if v_id is null then
    return jsonb_build_object('status', 'not_found');
  end if;
  return jsonb_build_object('status', 'saved', 'id', v_id);
end;
$$;

revoke all on function public.set_kitchen_reservation_status(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.set_kitchen_reservation_status(uuid, uuid, text) to service_role;
