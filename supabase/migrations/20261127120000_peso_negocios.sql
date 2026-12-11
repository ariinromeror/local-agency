-- Peso de cada negocio y del proyecto (lo lee solo el CRM, con la llave de servicio).
--   1. agency_tenant_usage(): por negocio, productos, fotos del bucket catalog-photos, bytes de
--      esas fotos y bytes de sus filas (catalog_items, orders, order_items).
--   2. agency_project_usage(): tamaño de la base y de todo el almacenamiento (para avisar cuando
--      se acerque al límite del plan de Supabase).
-- Ambas solo las ejecuta service_role (como catalog_photo_quota_left).

create function public.agency_tenant_usage()
returns table (
  tenant_id uuid,
  products integer,
  photos integer,
  photo_bytes bigint,
  data_bytes bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'agency_tenant_usage: only service_role may execute';
  end if;

  return query
  select
    t.id,
    coalesce(ci.n, 0)::integer,
    coalesce(ph.n, 0)::integer,
    coalesce(ph.bytes, 0)::bigint,
    (coalesce(ci.bytes, 0) + coalesce(od.bytes, 0) + coalesce(oi.bytes, 0))::bigint
  from public.tenants t
  left join (
    select c.tenant_id, count(*) as n, sum(pg_column_size(c.*)) as bytes
      from public.catalog_items c group by c.tenant_id
  ) ci on ci.tenant_id = t.id
  left join (
    select o.tenant_id, sum(pg_column_size(o.*)) as bytes
      from public.orders o group by o.tenant_id
  ) od on od.tenant_id = t.id
  left join (
    select i.tenant_id, sum(pg_column_size(i.*)) as bytes
      from public.order_items i group by i.tenant_id
  ) oi on oi.tenant_id = t.id
  left join (
    select split_part(so.name, '/', 1) as tenant_key,
           count(*) as n,
           sum(coalesce((so.metadata ->> 'size')::bigint, 0)) as bytes
      from storage.objects so
     where so.bucket_id = 'catalog-photos'
     group by split_part(so.name, '/', 1)
  ) ph on ph.tenant_key = t.id::text
  order by t.id;
end;
$$;

create function public.agency_project_usage()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'agency_project_usage: only service_role may execute';
  end if;

  return jsonb_build_object(
    'db_bytes', pg_database_size(current_database()),
    'storage_bytes', coalesce(
      (select sum(coalesce((so.metadata ->> 'size')::bigint, 0)) from storage.objects so), 0)
  );
end;
$$;

revoke all on function public.agency_tenant_usage() from public, anon, authenticated;
revoke all on function public.agency_project_usage() from public, anon, authenticated;
grant execute on function public.agency_tenant_usage() to service_role;
grant execute on function public.agency_project_usage() to service_role;
