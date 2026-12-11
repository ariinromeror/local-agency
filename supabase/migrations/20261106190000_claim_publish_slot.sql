-- Auditoría V-09: "Publicar tienda" comprobaba si había una publicación en curso y DESPUÉS
-- escribía el estado 'queued'. Dos clics casi simultáneos pasaban los dos la comprobación y
-- lanzaban dos ejecuciones del workflow.
--
-- claim_publish_slot hace comprobar y reservar en UNA sentencia (INSERT ... ON CONFLICT DO
-- UPDATE ... WHERE): solo gana quien encuentra el negocio sin ejecución en curso, o con una
-- caducada (empezó antes de p_stale_before). Devuelve true si ganó (y guardó p_state, que
-- trae la ejecución 'queued') y false si otra se le adelantó (sin tocar nada).
--
-- Solo service_role (agency-api). Si el negocio no existe falla la clave foránea.

create function public.claim_publish_slot(
  p_tenant_id uuid,
  p_state jsonb,
  p_stale_before timestamptz
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'claim_publish_slot: only service_role may execute';
  end if;

  if p_tenant_id is null or p_state is null or p_stale_before is null then
    raise exception 'claim_publish_slot: tenant_id, state and stale_before are required';
  end if;

  insert into public.tenant_publish_state as s (
    tenant_id, state, pending_count, run_status, checked_at, updated_at
  ) values (
    p_tenant_id,
    p_state,
    coalesce(jsonb_array_length(p_state -> 'pending'), 0),
    p_state #>> '{run,status}',
    nullif(p_state ->> 'checked_at', '')::timestamptz,
    timezone('utc', now())
  )
  on conflict (tenant_id) do update
  set state = excluded.state,
      pending_count = excluded.pending_count,
      run_status = excluded.run_status,
      checked_at = excluded.checked_at,
      updated_at = excluded.updated_at
  where s.run_status is null
     or s.run_status not in ('queued', 'in_progress')
     or coalesce((s.state #>> '{run,started_at}')::timestamptz, '-infinity'::timestamptz)
          < p_stale_before;

  -- FOUND es true solo si se insertó o actualizó una fila.
  return found;
end;
$$;

revoke all on function public.claim_publish_slot(uuid, jsonb, timestamptz) from public;
revoke all on function public.claim_publish_slot(uuid, jsonb, timestamptz) from anon;
revoke all on function public.claim_publish_slot(uuid, jsonb, timestamptz) from authenticated;
grant execute on function public.claim_publish_slot(uuid, jsonb, timestamptz) to service_role;
