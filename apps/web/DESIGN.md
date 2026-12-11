# DESIGN.md — tienda (`apps/web`)

Común a los 16 rubros. Cada rubro cambia sus colores (`packages/templates/themes/*.json`); Boutique también sus tipografías y formas.
Los valores viven en `src/styles/global.css`; las páginas usan nombres, nunca valores sueltos.

## Dirección

Tienda de barrio seria: fondo claro, mucho aire, foto del producto grande, un solo color de acción.
Móvil primero (375px); en escritorio crece la rejilla, no el diseño.

Horno del Barrio (`warm-bakery`): «negro madera con luz amarilla», tema oscuro. Fondo `#120e0b`, tarjetas `#1c1612`,
texto crema `#f3e9d8`, ámbar `#e2a64b` en botones y pocos detalles. La luz la ponen el video, las fotos y el ámbar.
Portada: video a pantalla completa (si el tema trae `hero`), título = lema del Sheet hasta la primera coma o punto,
un botón, «Hoy en el mostrador», «Cómo pedir» y horario. Sin video: banda oscura lisa y más baja.

Boutique (`soft-beauty`): marfil, arena y café; Jost e Instrument Serif locales; cápsula inferior; portada con foto (`cover`) sin «Hoy en el mostrador» ni «Cómo pedir». Todo en `theme-boutique.css`, bajo `html[data-theme="soft-beauty"]`.

## Color (por tema)

- `--color-ink` texto; `--color-ink-soft` texto secundario; ambos ≥ 4.5 sobre `canvas` y `surface`.
- `--color-canvas` fondo de página; `--color-surface` tarjetas y campos; `--color-line` separadores.
- `--color-accent` + `--color-accent-text`: **solo botones primarios**. Los enlaces van en tinta con subrayado (`.link`), porque el acento sobre `canvas` baja de 4.5 en varios temas.
- `--color-dark` / `--color-on-dark`: bandas oscuras (pie, portada).
- Un tema oscuro trae su propio `ok` y `danger` (más claros) y `color-scheme: dark` para los controles del navegador.
- Comunes a todos: `--color-ok` (abierto), `--color-danger` (errores, cerrado), `--color-field-line` (borde de campo, ≥ 3:1).

## Tipografía

- Títulos: Bricolage Grotesque 600–700 (`--font-display`), tracking -0.02em.
- Texto: Instrument Sans 400–600 (`--font-body`). Mínimo 16px en párrafos y campos (sin zoom en iOS).
- Escala: `--text-sm` 14 · `--text-base` 16 · `--text-lg` 18 · `--text-xl` 22 · `--text-2xl` 26→32 · `--text-3xl` 32→52 (fluida).
- Precios con cifras tabulares (`.price`). Medida de párrafo ≤ 65ch.

## Espaciado (base 4/8)

`--space-1` 4 · `--space-2` 8 · `--space-3` 12 · `--space-4` 16 · `--space-5` 24 · `--space-6` 32 · `--space-7` 48 · `--space-8` 64.
Más aire encima de un título que debajo. Contenedor `max-w-5xl`, márgenes laterales 16 (móvil) y 24.

## Forma

`--radius-sm` 8 (miniaturas) · `--radius-md` 12 (botones, campos) · `--radius-lg` 16 (tarjetas) · `--radius-pill` (chips, insignias).
Elevación: borde de 1px, sin sombra. La única sombra es la del panel de cookies.

## Toque y movimiento

- `--tap-min` 44px: todo lo que se toca mide al menos eso.
- `--ease-out` para entradas y respuestas, `--dur-fast` 160ms. Al pulsar, `scale(0.97)`. Sin animaciones al hacer scroll.
- Paso entre páginas (View Transitions): la que se va se difumina (380ms), la nueva sube 16px; la cabecera queda quieta.
- Video de portada con botón de pausa; no se carga con menos movimiento ni con ahorro de datos.
- `prefers-reduced-motion`: sin transformaciones ni paso animado entre páginas.

## Componentes

- `.btn-primary`: acento, texto `accent-text`, 600, alto `--tap-min`, radio md. Hover un poco más oscuro.
- `.btn-secondary`: superficie, borde `--color-field-line`, texto tinta. Para la acción secundaria.
- Deshabilitado (`:disabled`, `aria-disabled`): opacidad 0.5, sin hover ni pulsación.
- Foco: anillo de 2px en tinta con 2px de separación, en todos los controles.
- `.field`: input y select; 16px, alto `--tap-min`, borde `--color-field-line`, radio md. Con `aria-invalid="true"` el borde pasa a `--color-danger`.
- `.field-error`: 14px, `--color-danger`, debajo del campo, con `role="alert"`. Dice cómo arreglarlo.
- `.card`: superficie, borde línea, radio lg. Nunca una tarjeta dentro de otra.
- `.badge`: píldora pequeña 14px/600. Tonos: `data-tone="ok"` (`Abierto hoy`), `data-tone="danger"` (`Cerrado hoy`), `data-tone="muted"` (`Agotado`).
- `.chip`: filtro de categoría, píldora de 44px; activo en tinta.
- `.link`: tinta, subrayado fino con separación.
- Tarjeta de producto: foto cuadrada, nombre (2 líneas) y precio; 2 columnas en móvil, 3 desde 640px, 4 desde 1024px. Al tocarla abre una hoja inferior (`<dialog>`, `--ease-drawer`) con descripción, opciones y «Añadir al carrito»; desde 640px es un diálogo centrado. Filtros fijos bajo la cabecera (`--header-h`) en una fila que se desliza de lado.

## Estados

- Vacío: frase que dice qué pasa + una acción (ver catálogo, escribir por WhatsApp).
- Cargando: menos de 1 s, sin indicador; si tarda más, texto en el botón («Enviando…») y botón deshabilitado.
- Error: qué pasó y cómo seguir, en `.field-error` o en un aviso con `role="alert"`.

## Imágenes e iconos

- Foto del producto: cuadrada en la tarjeta, 4:3 en la hoja; `object-fit: cover`. Sin texto encima.
- Mientras el Sheet traiga el dibujo de muestra (`demo-*.svg`) se usa una foto de muestra de `public/images/muestra/` (créditos en `creditos.json`); la foto real del negocio siempre manda.
- Precios en dólares con `es-EC`: «$4,50».
- Iconos: SVG en línea de 1.75px, mismo trazo en todo el sitio. Nada de emoji como icono.
