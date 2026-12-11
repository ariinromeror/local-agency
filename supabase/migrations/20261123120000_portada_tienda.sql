-- Task 6 del plan «boutique ropa y personalización»: foto de portada propia.
--   * panel_store_settings(p_tenant_id) pasa de seis a siete claves: se añade portada_url (la
--     foto que la dueña sube en Ajustes, del bucket catalog-photos de su negocio). Si no la
--     tiene la clave no sale y la tienda usa la foto de muestra del tema.
--   * Mismos permisos que antes (la lee el build de la tienda con la clave pública, anon) y
--     mismo filtro: solo negocios con catalog_source = 'panel'.
--   * tenants.store_settings es jsonb: no hay columna nueva. owner-api valida que la URL sea de
--     este negocio y tenga tope de 500 caracteres.

create or replace function public.panel_store_settings(p_tenant_id uuid)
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
  'Datos de la tienda (nombre, lema, horario, dirección, WhatsApp, cómo pagar, portada) de un negocio con catálogo en el panel, para el build de la tienda (clave pública). Null si sigue en Sheet.';
