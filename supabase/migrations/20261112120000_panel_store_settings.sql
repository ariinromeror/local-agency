-- Corte 2 del panel, Task 6: «Ajustes» del panel (datos de la tienda sin Sheet).
--   * tenants.store_settings (jsonb): lo que hoy sale de la hoja Config, para negocios con
--     catalog_source = 'panel'. Mismas claves que la hoja: nombre_negocio, mensaje_bienvenida,
--     horarios, direccion, whatsapp. Lo escribe solo owner-api (service_role).
--   * panel_store_settings(p_tenant_id): devuelve solo esas cinco claves de un negocio en
--     'panel' (null si sigue en 'sheet' o no existe). La lee el build de la tienda con la clave
--     pública (anon): expone solo lo que la tienda ya muestra.

alter table public.tenants
  add column store_settings jsonb not null default '{}'::jsonb;

alter table public.tenants
  add constraint tenants_store_settings_is_object
  check (jsonb_typeof(store_settings) = 'object');

create function public.panel_store_settings(p_tenant_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'nombre_negocio', t.store_settings -> 'nombre_negocio',
    'mensaje_bienvenida', t.store_settings -> 'mensaje_bienvenida',
    'horarios', t.store_settings -> 'horarios',
    'direccion', t.store_settings -> 'direccion',
    'whatsapp', t.store_settings -> 'whatsapp'
  ))
  from public.tenants as t
  where t.id = p_tenant_id and t.catalog_source = 'panel';
$$;

revoke all on function public.panel_store_settings(uuid) from public;
grant execute on function public.panel_store_settings(uuid) to anon, authenticated, service_role;

comment on function public.panel_store_settings(uuid) is
  'Datos de la tienda (nombre, lema, horario, dirección, WhatsApp) de un negocio con catálogo en el panel, para el build de la tienda (clave pública). Null si sigue en Sheet.';
