-- Paso 2 del plan «CRM, dominio e inventario»: el nombre de la tienda tiene una sola fuente.
--   * Antes había dos: tenants.name (lo edita el CRM; lo usan el panel y los avisos) y
--     tenants.store_settings -> 'nombre_negocio' (lo editaba el panel; lo leía la tienda).
--   * Ahora panel_store_settings(p_tenant_id) devuelve nombre_negocio = tenants.name, así el
--     nombre nunca falta ni difiere entre la tienda, el panel y los mensajes de WhatsApp.
--   * La clave vieja del jsonb se queda sin uso (no se borran datos).
--   * Mismos permisos y mismo filtro (catalog_source = 'panel') que antes.

create or replace function public.panel_store_settings(p_tenant_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'nombre_negocio', to_jsonb(t.name),
    'mensaje_bienvenida', t.store_settings -> 'mensaje_bienvenida',
    'horarios', t.store_settings -> 'horarios',
    'direccion', t.store_settings -> 'direccion',
    'whatsapp', t.store_settings -> 'whatsapp',
    'texto_pago', t.store_settings -> 'texto_pago',
    'portada_url', t.store_settings -> 'portada_url'
  ))
  from public.tenants as t
  where t.id = p_tenant_id and t.catalog_source = 'panel';
$$;

revoke all on function public.panel_store_settings(uuid) from public;
grant execute on function public.panel_store_settings(uuid) to anon, authenticated, service_role;

comment on function public.panel_store_settings(uuid) is
  'Datos de la tienda de un negocio con catálogo en el panel, para el build de la tienda (clave pública). El nombre sale de tenants.name; se edita solo desde el CRM. Null si sigue en Sheet.';
