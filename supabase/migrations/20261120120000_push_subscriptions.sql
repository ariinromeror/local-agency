-- B6 (M4): avisos de pedido al celular del dueño (Web Push).
--
--   * public.push_subscriptions: un aparato (navegador o app instalada) que recibe los avisos de un
--     negocio. `endpoint` es único: el mismo aparato solo puede estar en un negocio a la vez.
--   * public.save_push_subscription(): la única forma de guardar un aparato. Lo reasigna si el mismo
--     `endpoint` entra con otro dueño y deja como máximo 5 aparatos por negocio (se va el más viejo):
--     cada envío cuesta CPU en el Worker, y Apple no avisa enseguida de los aparatos que ya no existen.
-- Solo service_role (owner-api y order-worker); la tabla no tiene políticas RLS.
-- Pruebas: supabase/tests/push_subscriptions.sql (PU1 a PU9) y RG5 de rls_guard.sql.
--
-- Orden de despliegue: la tabla es nueva y nadie la usa todavía, así que se aplica antes de desplegar
-- owner-api y order-worker (que ya la usan). No cambia nada existente.

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  endpoint text not null unique
    check (endpoint ~ '^https://' and length(endpoint) <= 2048),
  p256dh text not null check (length(p256dh) between 80 and 100),
  auth text not null check (length(auth) between 20 and 30),
  platform text not null default 'otra'
    check (platform in ('ios', 'android', 'escritorio', 'otra')),
  created_at timestamptz not null default now(),
  last_success_at timestamptz,
  last_failure_at timestamptz
);

create index push_subscriptions_tenant_id_idx on public.push_subscriptions (tenant_id, created_at desc);

alter table public.push_subscriptions enable row level security;

revoke all on public.push_subscriptions from anon, authenticated;

comment on table public.push_subscriptions is
  'Aparatos del dueño que reciben el aviso de pedido por Web Push (máximo 5 por negocio). `platform` es solo informativa. Solo service_role.';
comment on column public.push_subscriptions.created_at is
  'Se renueva cada vez que el aparato se vuelve a suscribir; el más viejo es el primero en irse al pasar de 5.';

create function public.save_push_subscription(
  p_tenant_id uuid,
  p_user_id uuid,
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_platform text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'save_push_subscription: only service_role may execute';
  end if;

  insert into public.push_subscriptions (tenant_id, user_id, endpoint, p256dh, auth, platform)
  values (p_tenant_id, p_user_id, p_endpoint, p_p256dh, p_auth, p_platform)
  on conflict (endpoint) do update
    set tenant_id = excluded.tenant_id,
        user_id = excluded.user_id,
        p256dh = excluded.p256dh,
        auth = excluded.auth,
        platform = excluded.platform,
        created_at = now(),
        last_failure_at = null;

  -- Como máximo los 5 más recientes por negocio.
  delete from public.push_subscriptions
  where tenant_id = p_tenant_id
    and id not in (
      select id from public.push_subscriptions
      where tenant_id = p_tenant_id
      order by created_at desc, id
      limit 5
    );
end;
$$;

revoke all on function public.save_push_subscription(uuid, uuid, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.save_push_subscription(uuid, uuid, text, text, text, text)
  to service_role;

comment on function public.save_push_subscription(uuid, uuid, text, text, text, text) is
  'Guarda o reasigna un aparato de avisos y deja como máximo 5 por negocio. Solo service_role.';
