-- Bloque 5 de la semana corta, Task 22: «Cómo pagar» en Ajustes y en la tienda.
--   * panel_store_settings(p_tenant_id) pasa de cinco a seis claves: se añade texto_pago (la
--     misma clave que ya usa la hoja Config y que la tienda muestra al enviar el pedido y en
--     «Preguntas»). Sigue devolviendo solo estas claves y solo de un negocio con
--     catalog_source = 'panel' (null si sigue en 'sheet' o no existe).
--   * Mismos permisos que antes: la lee el build de la tienda con la clave pública (anon).
--   * tenants.store_settings es jsonb: no hay columna nueva. El tope de 200 caracteres lo pone
--     owner-api al guardar. Una tienda que aún no lo tiene no lo muestra (la clave no sale).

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
    'texto_pago', t.store_settings -> 'texto_pago'
  ))
  from public.tenants as t
  where t.id = p_tenant_id and t.catalog_source = 'panel';
$$;

revoke all on function public.panel_store_settings(uuid) from public;
grant execute on function public.panel_store_settings(uuid) to anon, authenticated, service_role;

comment on function public.panel_store_settings(uuid) is
  'Datos de la tienda (nombre, lema, horario, dirección, WhatsApp, cómo pagar) de un negocio con catálogo en el panel, para el build de la tienda (clave pública). Null si sigue en Sheet.';
