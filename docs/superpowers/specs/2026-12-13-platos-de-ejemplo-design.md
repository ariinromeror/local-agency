# Platos de ejemplo al crear un restaurante — diseño corto

Pedido por Arin (2026-12-13). Para negocios NO técnicos: debe verse útil en 10 segundos.

## Para qué

Hoy «Platos» sale vacío en un restaurante nuevo. Con platos de muestra el dueño ve coste y ganancia reales desde el primer día, y los edita o borra como cualquier otro.

## Metas

- Al crear un negocio de rubro `restaurante`, ya tiene unos platos con ingredientes, cantidades y precios.
- Son filas normales de `kitchen_*`: el dueño las edita o borra con las pantallas de siempre.
- Todo o nada: si falla la carga, no queda medio cargado.

## No metas

- No se tocan restaurantes que ya existen.
- Sin botón «Cargar ejemplos» ni «Borrar todos» (decidido: se ven desde el principio; borrar de a uno basta por ahora).
- Sin gastos ni reservas de ejemplo (mi decisión: solo platos).
- Sin tablas, claves ni app nuevas.

## Enfoques (elegido: B)

- A. `agency-api` inserta con código, fila a fila. Descartado: puede quedar a medias.
- **B. Función SQL `kitchen_seed_sample(tenant_id)` que `agency-api` llama al crear el restaurante.** Elegido por Arin: todo o nada, se prueba con prueba SQL, igual que el Resumen.
- C. Disparador automático en la base. Descartado: oculto y difícil de apagar o cambiar.

## Diseño

- Migración nueva con la función `kitchen_seed_sample(p_tenant uuid)`; solo `service_role` puede ejecutarla.
- Idempotente: si el negocio ya tiene algún plato o ingrediente, no hace nada (así un doble clic o reintento no duplica ni pisa lo del dueño).
- En `agency-api`, tras crear el negocio con vertical `restaurante`, llama a la función. Si falla, el negocio se crea igual y se anota el aviso en el resultado (mi decisión: crear un restaurante nunca debe fallar por los ejemplos).
- Contenido (mi decisión, corregible): 6 platos típicos con 3–5 ingredientes cada uno, nombres en español, precios en céntimos de la moneda del negocio sin conversión. Ejemplos: tortilla de patatas, ensalada mixta, croquetas, hamburguesa, pasta al tomate, flan. Ingredientes compartidos entre platos (huevo, patata, aceite…) para que se vea cómo se reparten.
- Coherencia: todos los platos con ganancia positiva; uno con semáforo ámbar/rojo para que el dueño vea qué significa (mi decisión).

## Pruebas

- Prueba SQL `supabase/tests/`: crea negocio, llama a la función, comprueba 6 platos y sus líneas; segunda llamada no duplica; negocio con platos previos queda intacto; otro negocio no se mezcla.
- Prueba de `agency-api`: restaurante crea y llama a la función; rubro distinto no llama; fallo de la función no rompe la creación.

## Pasos (una ventana cada uno)

1. Migración + prueba SQL.
2. `agency-api`: llamar a la función al crear + pruebas + aplicar y desplegar.
