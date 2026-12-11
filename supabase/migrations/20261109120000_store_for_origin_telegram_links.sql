-- Servicio de pedidos único (ADR-022): un solo order-worker atiende a todas las tiendas.
--   * public.store_for_origin(): la tienda a la que pertenece una web (la integración 'site' de
--     tenant_integrations), con su nombre, moneda, Sheet y chat de Telegram. El Worker la usa en cada
--     petición para saber a quién pertenece el pedido.
--   * public.telegram_link_codes: códigos de un solo uso que el CRM genera y el dueño canjea al pulsar
--     «Iniciar» en el bot. Sustituyen al payload `tenant_<slug>`, que se podía adivinar.
--   * public.claim_telegram_link(): canjea el código y conecta el chat del dueño a su tienda.
-- Todo es solo de service_role (agency-api y order-worker). La tabla no tiene políticas RLS.

-- 1) Códigos de enlace de Telegram.
create table public.telegram_link_codes (
  code text primary key check (code ~ '^[A-Za-z0-9_-]{24}$'),
  tenant_id uuid not null references public.tenants (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  used_at timestamptz
);

create index telegram_link_codes_tenant_id_idx on public.telegram_link_codes (tenant_id);

alter table public.telegram_link_codes enable row level security;

revoke all on public.telegram_link_codes from anon, authenticated;

comment on table public.telegram_link_codes is
  'Códigos de un solo uso (24 caracteres, caducan a los 7 días) para conectar el chat de Telegram de un negocio. Solo service_role.';

-- 2) La tienda de una web. Cero o una fila: la unicidad (kind, external_id) de tenant_integrations
--    garantiza que una web es de un solo negocio. No filtra por estado: create_order ya comprueba
--    que el negocio esté habilitado.
create function public.store_for_origin(p_origin text)
returns table (
  tenant_id uuid,
  name text,
  currency text,
  sheet_id text,
  telegram_chat_id text,
  site_url text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'store_for_origin: only service_role may execute';
  end if;

  return query
  select
    t.id,
    t.name,
    c.currency,
    (select i.external_id from public.tenant_integrations as i
      where i.tenant_id = t.id and i.kind = 'sheet'),
    (select i.external_id from public.tenant_integrations as i
      where i.tenant_id = t.id and i.kind = 'telegram'),
    s.external_id
  from public.tenant_integrations as s
  join public.tenants as t on t.id = s.tenant_id
  join public.countries as c on c.code = t.country_code
  where s.kind = 'site' and s.external_id = p_origin;
end;
$$;

revoke all on function public.store_for_origin(text) from public, anon, authenticated;
grant execute on function public.store_for_origin(text) to service_role;

comment on function public.store_for_origin(text) is
  'Tienda dueña de una web (origen sin barra final): nombre, moneda, Sheet y chat de Telegram. Solo service_role.';

-- 3) Canjear un código de enlace. Devuelve {"result":"connected","tenant_id":…,"name":…},
--    {"result":"invalid_code"} (no existe, caducó, ya se usó desde otro chat) o
--    {"result":"chat_in_use"} (ese chat ya recibe los pedidos de otro negocio; el código no se gasta).
--    Si Telegram reintenta el webhook o el dueño pulsa «Iniciar» dos veces desde el mismo chat,
--    responde "connected" otra vez.
create function public.claim_telegram_link(p_code text, p_chat_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_chat text;
  v_tenant uuid;
  v_used_at timestamptz;
  v_expires_at timestamptz;
  v_name text;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'claim_telegram_link: only service_role may execute';
  end if;

  v_chat := nullif(btrim(coalesce(p_chat_id, '')), '');
  if nullif(btrim(coalesce(p_code, '')), '') is null or v_chat is null then
    return jsonb_build_object('result', 'invalid_code');
  end if;

  -- Bloquea la fila: dos canjes del mismo código a la vez se ponen en fila.
  select l.tenant_id, l.used_at, l.expires_at
  into v_tenant, v_used_at, v_expires_at
  from public.telegram_link_codes as l
  where l.code = p_code
  for update;

  if not found then
    return jsonb_build_object('result', 'invalid_code');
  end if;

  select t.name into v_name from public.tenants as t where t.id = v_tenant;

  if v_used_at is not null then
    if exists (
      select 1 from public.tenant_integrations as i
      where i.tenant_id = v_tenant and i.kind = 'telegram' and i.external_id = v_chat
    ) then
      return jsonb_build_object('result', 'connected', 'tenant_id', v_tenant, 'name', v_name);
    end if;
    return jsonb_build_object('result', 'invalid_code');
  end if;

  if v_expires_at <= now() then
    return jsonb_build_object('result', 'invalid_code');
  end if;

  if exists (
    select 1 from public.tenant_integrations as i
    where i.kind = 'telegram' and i.external_id = v_chat and i.tenant_id <> v_tenant
  ) then
    return jsonb_build_object('result', 'chat_in_use');
  end if;

  -- Carrera con otro negocio que conecta el mismo chat justo ahora: lo decide la unicidad de la base.
  begin
    perform public.set_tenant_integration(v_tenant, 'telegram', v_chat);
  exception when unique_violation then
    return jsonb_build_object('result', 'chat_in_use');
  end;

  update public.telegram_link_codes set used_at = now() where code = p_code;

  return jsonb_build_object('result', 'connected', 'tenant_id', v_tenant, 'name', v_name);
end;
$$;

revoke all on function public.claim_telegram_link(text, text) from public, anon, authenticated;
grant execute on function public.claim_telegram_link(text, text) to service_role;

comment on function public.claim_telegram_link(text, text) is
  'Canjea un código de telegram_link_codes y conecta el chat al negocio. Solo service_role.';
