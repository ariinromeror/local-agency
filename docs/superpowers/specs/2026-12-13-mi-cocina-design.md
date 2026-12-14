# Mi Cocina (rubro Restaurante) — diseño corto

Aprobado por Arin en su petición del 2026-12-13 (5 pasos, uno por ventana).

## Para qué

El dueño de un restaurante lleva recetas y gastos en Excel. Le cuesta saber cuánto cuesta cada plato y llevar luz, agua, gas y nóminas. Debe ser muy básico e intuitivo.

## Metas

- Pantalla «Platos»: crear plato, ingredientes con cantidad y precio, coste y ganancia al instante.
- Pantalla «Gastos»: añadir gasto y ver el total del mes por tipo (luz, agua, gas, nóminas, otros).
- Rubro «Restaurante» en la agencia; el panel muestra «Platos» y «Gastos» solo a ese rubro.

## No metas

- Sin app nueva, sin base de datos nueva, sin claves nuevas.
- Sin tienda ni carta para clientes: son dos herramientas internas del dueño.
- Sin inventario, sin proveedores, sin informes avanzados.

## Enfoques (elegido: A)

- **A. Tablas propias `kitchen_*` en el Supabase de siempre, escritura por owner-api (service_role), lectura RLS por miembro.** Igual que catálogo y ventas. Elegido: es lo que ya usa el proyecto.
- B. Reusar `catalog_items` para platos. Descartado: mezcla la carta pública con herramientas internas.
- C. Guardar todo en JSON dentro del negocio. Descartado: sin totales ni integridad.

## Datos (paso 1)

- `kitchen_ingredients`: nombre, unidad (`kg`, `l` o `ud`), precio por esa unidad (`price_minor`, entero en céntimos como el resto).
- `kitchen_dishes`: nombre, precio de venta (`sale_price_minor`).
- `kitchen_dish_items`: plato, ingrediente, cantidad en la unidad del ingrediente (ej. 0,25 kg). El coste del plato = suma(cantidad × precio); se calcula en pantalla (paso 3), no se guarda.
- `kitchen_expenses`: tipo (`luz`, `agua`, `gas`, `nominas`, `otros`), importe, fecha del gasto, nota opcional. El total del mes se suma en la API/pantalla.
- Todas con `tenant_id`, RLS activa, solo lectura para miembros; escrituras solo service_role. Las líneas de plato llevan clave compuesta con `tenant_id`, así un plato no puede usar ingredientes de otro negocio.
- Borrar un ingrediente en uso se bloquea (la API lo explicará en el paso 2). Borrar un plato borra sus líneas. Borrar el negocio lo borra todo (cascade).
- Moneda: la del negocio (no se guarda por fila).

## Decisiones mías (corregibles)

- Unidades solo `kg`, `l`, `ud`; la pantalla podrá escribir en gramos/ml y convertir.
- Nombres únicos por negocio sin distinguir mayúsculas.

## Pasos

1. Base de datos (migración `20261213120000_mi_cocina.sql` + prueba `supabase/tests/mi_cocina.sql`).
2. owner-api: rutas crear/editar/borrar platos, ingredientes, gastos.
3. Pantalla «Platos».
4. Pantalla «Gastos».
5. Rubro `restaurante` en verticals + menú del panel por rubro.
