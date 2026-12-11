-- T28 (ADR 021, decisión 2-A / auditoría AR-04, DB-06, V-05): la configuración por negocio
-- (Google Sheet, URL del sitio, chat de Telegram) vivía dentro del jsonb tenants.branding, sin
-- validación ni unicidad y reescrita entera en cada cambio, mientras tenant_integrations, creada
-- para eso, no se usaba. Pasa a vivir en tenant_integrations:
--   * kind 'sheet' (sheet_id), 'site' (site_url, sin barra final) y 'telegram' (chat de operaciones);
--   * unique (kind, external_id): dos negocios no pueden compartir Sheet, sitio ni chat, y es la base
--     de datos quien lo garantiza (sin condiciones de carrera);
--   * public.set_tenant_integration() hace el alta, el cambio y la baja de forma atómica.
-- tenants.branding conserva solo la apariencia y el checklist de aprovisionamiento.
--
-- La migración COPIA los valores existentes y después los quita de branding. Si hay valores
-- repetidos entre negocios se detiene antes de tocar nada, con un mensaje que los lista.
-- Orden de despliegue: aplicar esta migración y desplegar agency-api a la vez (la API nueva lee de
-- tenant_integrations; la anterior leía de branding).

-- 1) Comprobación previa: ningún valor repetido entre negocios.
do $$
declare
  v_dups text;
begin
  with vals as (
    select 'sheet' as kind, nullif(btrim(t.branding ->> 'sheet_id'), '') as val, t.slug from public.tenants t
    union all
    select 'site', nullif(regexp_replace(btrim(coalesce(t.branding ->> 'site_url', '')), '/+$', ''), ''), t.slug from public.tenants t
    union all
    select 'telegram', nullif(btrim(t.branding ->> 'telegram_ops_chat_id'), ''), t.slug from public.tenants t
  )
  select string_agg(kind || ' "' || val || '" en: ' || slugs, '; ')
  into v_dups
  from (
    select kind, val, string_agg(slug, ', ' order by slug) as slugs
    from vals where val is not null
    group by kind, val having count(*) > 1
  ) d;

  if v_dups is not null then
    raise exception 'tenant_integrations: hay valores repetidos entre negocios; corrígelos en tenants.branding antes de migrar: %', v_dups;
  end if;
end;
$$;

-- 2) Tipo nuevo 'site' y unicidad global por tipo.
alter table public.tenant_integrations drop constraint if exists tenant_integrations_kind_check;
alter table public.tenant_integrations
  add constraint tenant_integrations_kind_check
  check (kind in ('whatsapp', 'sheet', 'telegram', 'google_calendar', 'site'));

alter table public.tenant_integrations
  add constraint tenant_integrations_kind_external_unique unique (kind, external_id);

comment on table public.tenant_integrations is
  'Integraciones por negocio (ADR 021): sheet = sheet_id, site = URL del sitio (sin barra final), telegram = chat de operaciones, google_calendar = calendarId, whatsapp = phone_number_id. Los secretos nunca van aquí. Unicidad global por (kind, external_id).';

-- 3) Copia de lo que había en branding.
insert into public.tenant_integrations (tenant_id, kind, external_id, status)
select t.id, 'sheet', btrim(t.branding ->> 'sheet_id'), 'active'
from public.tenants t
where nullif(btrim(t.branding ->> 'sheet_id'), '') is not null
on conflict (tenant_id, kind) do nothing;

insert into public.tenant_integrations (tenant_id, kind, external_id, status)
select t.id, 'site', regexp_replace(btrim(t.branding ->> 'site_url'), '/+$', ''), 'active'
from public.tenants t
where nullif(regexp_replace(btrim(coalesce(t.branding ->> 'site_url', '')), '/+$', ''), '') is not null
on conflict (tenant_id, kind) do nothing;

insert into public.tenant_integrations (tenant_id, kind, external_id, status)
select t.id, 'telegram', btrim(t.branding ->> 'telegram_ops_chat_id'), 'active'
from public.tenants t
where nullif(btrim(t.branding ->> 'telegram_ops_chat_id'), '') is not null
on conflict (tenant_id, kind) do nothing;

update public.tenants
set branding = branding - 'sheet_id' - 'site_url' - 'telegram_ops_chat_id'
where branding ?| array['sheet_id', 'site_url', 'telegram_ops_chat_id'];

-- 4) Alta, cambio y baja atómicos. Solo service_role (agency-api).
--    p_external_id nulo o en blanco borra la integración. Un valor ya usado por OTRO negocio
--    lanza unique_violation (SQLSTATE 23505), que la API traduce a "ya está en uso".
create function public.set_tenant_integration(
  p_tenant_id uuid,
  p_kind text,
  p_external_id text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ext text;
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'set_tenant_integration: only service_role may execute';
  end if;

  if p_tenant_id is null or p_kind is null then
    raise exception 'set_tenant_integration: tenant_id and kind are required';
  end if;

  if p_kind not in ('whatsapp', 'sheet', 'telegram', 'google_calendar', 'site') then
    raise exception 'set_tenant_integration: invalid kind %', p_kind;
  end if;

  v_ext := nullif(btrim(coalesce(p_external_id, '')), '');
  if v_ext is not null and p_kind = 'site' then
    v_ext := nullif(regexp_replace(v_ext, '/+$', ''), '');
  end if;

  if v_ext is null then
    delete from public.tenant_integrations
    where tenant_id = p_tenant_id and kind = p_kind;
    return;
  end if;

  insert into public.tenant_integrations (tenant_id, kind, external_id, status)
  values (p_tenant_id, p_kind, v_ext, 'active')
  on conflict (tenant_id, kind) do update
  set external_id = excluded.external_id,
      status = 'active',
      updated_at = timezone('utc', now());
end;
$$;

revoke all on function public.set_tenant_integration(uuid, text, text) from public;
revoke all on function public.set_tenant_integration(uuid, text, text) from anon;
revoke all on function public.set_tenant_integration(uuid, text, text) from authenticated;
grant execute on function public.set_tenant_integration(uuid, text, text) to service_role;

-- 5) El listado de negocios trae las integraciones en la misma llamada (T19).
create or replace function public.tenants_with_entitlements()
returns setof jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if coalesce(auth.role(), '') is distinct from 'service_role' then
    raise exception 'tenants_with_entitlements: only service_role may execute';
  end if;

  return query
  select jsonb_build_object(
    'id', t.id,
    'slug', t.slug,
    'name', t.name,
    'country_code', t.country_code,
    'status', t.status,
    'paid_until', t.paid_until,
    'order_channel', t.order_channel,
    'fulfillment_methods', t.fulfillment_methods,
    'trial_days', t.trial_days,
    'plan_days', t.plan_days,
    'branding', t.branding,
    'integrations', coalesce(
      (select jsonb_object_agg(i.kind, i.external_id)
       from public.tenant_integrations as i
       where i.tenant_id = t.id),
      '{}'::jsonb),
    'entitlements', public.tenant_entitlements(t.id)
  )
  from public.tenants as t
  order by t.slug;
end;
$$;
