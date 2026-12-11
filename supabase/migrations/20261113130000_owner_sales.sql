-- Semana corta del panel, bloque 2: ventas del negocio por día.
--
-- owner_sales(p_tenant, p_from, p_to, p_tz) suma los pedidos que el dueño ya sacó de «recibido»
-- (status <> 'recibido' y confirmed_at no nulo) con confirmed_at en [p_from, p_to). El día de cada
-- venta es (confirmed_at at time zone p_tz)::date, o sea el día del negocio y no el del celular.
-- Devuelve { count, total_minor, days: [{ day, count, total_minor }] }, días de más reciente a más
-- antiguo y solo los que tienen ventas. Solo service_role (lo llama owner-api con el negocio de la
-- sesión). Rango máximo: 367 días, por si owner-api falla en su propio tope de 366.

create index if not exists orders_tenant_confirmed_at_idx
  on public.orders (tenant_id, confirmed_at);

create or replace function public.owner_sales(
  p_tenant uuid,
  p_from timestamptz,
  p_to timestamptz,
  p_tz text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'owner_sales: only service_role may execute';
  end if;

  if p_tz is null or not exists (select 1 from pg_catalog.pg_timezone_names where name = p_tz) then
    raise exception 'owner_sales: invalid timezone';
  end if;

  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '367 days' then
    raise exception 'owner_sales: invalid range';
  end if;

  with sales as (
    select (o.confirmed_at at time zone p_tz)::date as day, o.subtotal_minor
    from public.orders as o
    where o.tenant_id = p_tenant
      and o.status <> 'recibido'
      and o.confirmed_at is not null
      and o.confirmed_at >= p_from
      and o.confirmed_at < p_to
  ),
  per_day as (
    select s.day, count(*) as n, sum(s.subtotal_minor)::bigint as total
    from sales as s
    group by s.day
  )
  select jsonb_build_object(
    'count', coalesce(sum(d.n), 0)::bigint,
    'total_minor', coalesce(sum(d.total), 0)::bigint,
    'days', coalesce(
      jsonb_agg(
        jsonb_build_object('day', to_char(d.day, 'YYYY-MM-DD'), 'count', d.n, 'total_minor', d.total)
        order by d.day desc
      ),
      '[]'::jsonb
    )
  )
  into v_result
  from per_day as d;

  return v_result;
end;
$$;

revoke all on function public.owner_sales(uuid, timestamptz, timestamptz, text) from public;
revoke all on function public.owner_sales(uuid, timestamptz, timestamptz, text) from anon;
revoke all on function public.owner_sales(uuid, timestamptz, timestamptz, text) from authenticated;
grant execute on function public.owner_sales(uuid, timestamptz, timestamptz, text) to service_role;
