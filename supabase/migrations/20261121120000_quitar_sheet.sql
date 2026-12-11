-- B10 (M8), segundo tiempo: la base ya no sabe de Google Sheets.
-- Va DESPUÉS de desplegar el código que no lo usa (order-worker, agency-api, CRM y workflow de
-- publicación): si se aplicara antes, `store_for_origin` dejaría de traer columnas que el
-- order-worker anterior aún lee.
--
--   * tenants.catalog_source: todo negocio pasa a 'panel' y el check solo admite 'panel'. La
--     columna SE QUEDA: ocho funciones SQL la leen (`... catalog_source = 'panel'`).
--   * tenant_integrations: se borran las filas de tipo 'sheet'; el check y set_tenant_integration
--     dejan de admitir 'sheet'.
--   * tenant_publish_state: se quitan pending_count y checked_at (B7 dejó de usarlas) y
--     claim_publish_slot deja de escribirlas.
--   * store_for_origin(): sin sheet_id ni catalog_source. Telegram no se toca (B9).
-- Pruebas: supabase/tests/quitar_sheet.sql (QS1 a QS6).

-- 1) catalog_source: solo 'panel'.
update public.tenants set catalog_source = 'panel' where catalog_source <> 'panel';

alter table public.tenants drop constraint tenants_catalog_source_check;
alter table public.tenants
  add constraint tenants_catalog_source_check check (catalog_source = 'panel');

comment on column public.tenants.catalog_source is
  'De dónde sale el catálogo de la tienda: siempre ''panel'' (catalog_items). Se conserva la columna porque varias funciones SQL la leen.';

-- 2) Integraciones: sin 'sheet'.
delete from public.tenant_integrations where kind = 'sheet';

alter table public.tenant_integrations drop constraint tenant_integrations_kind_check;
alter table public.tenant_integrations
  add constraint tenant_integrations_kind_check
  check (kind in ('whatsapp', 'telegram', 'google_calendar', 'site'));

comment on table public.tenant_integrations is
  'Integraciones por negocio (ADR 021): site = URL del sitio (sin barra final), telegram = chat de operaciones, google_calendar y whatsapp reservados. Un valor no puede repetirse entre negocios.';

create or replace function public.set_tenant_integration(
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

  if p_kind not in ('whatsapp', 'telegram', 'google_calendar', 'site') then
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

-- 3) Estado de publicación: sin pending_count ni checked_at.
alter table public.tenant_publish_state
  drop column pending_count,
  drop column checked_at;

comment on table public.tenant_publish_state is
  'Estado y última ejecución de publicación por negocio. Solo service_role.';

create or replace function public.claim_publish_slot(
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
    tenant_id, state, run_status, updated_at
  ) values (
    p_tenant_id,
    p_state,
    p_state #>> '{run,status}',
    timezone('utc', now())
  )
  on conflict (tenant_id) do update
  set state = excluded.state,
      run_status = excluded.run_status,
      updated_at = excluded.updated_at
  where s.run_status is null
     or s.run_status not in ('queued', 'in_progress')
     or coalesce((s.state #>> '{run,started_at}')::timestamptz, '-infinity'::timestamptz)
          < p_stale_before;

  -- FOUND es true solo si se insertó o actualizó una fila.
  return found;
end;
$$;

-- 4) store_for_origin(): sin sheet_id ni catalog_source (cambia lo que devuelve: se recrea).
drop function public.store_for_origin(text);

create function public.store_for_origin(p_origin text)
returns table (
  tenant_id uuid,
  name text,
  currency text,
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
  'La tienda a la que pertenece una web (Origin): negocio, moneda y Telegram. Solo service_role.';
