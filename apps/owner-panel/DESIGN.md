# DESIGN.md — panel del dueño (`apps/owner-panel`)

Dirección **«Resaltador»**: papel claro, tinta casi negra y un amarillo que solo marca lo que espera una acción tuya.
Los valores viven en `src/styles/global.css`; las páginas usan nombres de clase y variables, nunca valores sueltos.

## Reglas

- Sin logo ni monograma; la marca de la agencia no aparece. El título del panel es el nombre del negocio.
- Móvil primero (375 px). Desde 1024 px: menú lateral; debajo, 4 pestañas abajo y menú desplegable.
- **El amarillo (`--color-mark`) es solo para atención:** contador de pedidos nuevos, etiqueta «Nuevo», punto de pendientes del menú y acciones que esperan por ti (`.btn-attention`). Nunca en todos los botones.
- Una sola acción principal por pantalla, en tinta (`.btn-primary`). El resto, `.btn`.
- Un estado nunca va solo en color: lleva texto o la franja gruesa de `.band`.

## Color

| Variable                         | Valor              | Uso                                 |
| -------------------------------- | ------------------ | ----------------------------------- |
| `--color-ink`                    | `#0f0f10`          | texto, acción principal, foco       |
| `--color-ink-soft`               | `#55555a`          | texto secundario                    |
| `--color-paper`                  | `#f7f7f5`          | fondo de página                     |
| `--color-panel`                  | `#ffffff`          | tarjetas, campos, listas            |
| `--color-line`                   | `#d6d6d1`          | separadores                         |
| `--color-field-line`             | `#8d8d92`          | borde de campos y botones (≥ 3:1)   |
| `--color-mark`                   | marca amarilla     | solo atención (texto encima: tinta) |
| `--color-danger` / `ok` / `warn` | rojo, verde, ámbar | errores, confirmaciones, avisos     |

## Tipografía

Figtree, archivo propio (licencia OFL en `public/fonts/figtree/`); no se pide nada a Google. Solo pesos 400, 500 y 600.
`.t-title` 24 · `.t-heading` 18 · `.t-body` 16 · `.t-secondary` 14 · `.t-meta` 12. Campos y párrafos de 16 px (iOS no hace zoom). Cifras con `.num`.

## Componentes (`@layer components`)

`.btn` (+ `-primary`, `-attention`, `-danger`) · `.field` · `.label` · `.hint` · `.card` · `.list-frame` (lista con marco y separadores) · `.band` (+ `-warn`, `-danger`, `-ok`) · `.tag` (+ `-attention`, `-ok`, `-danger`, `-muted`) · `.mark` · `.link`.
Toque mínimo 44 px. Esquinas: controles 8 px, superficies 12 px. Sin sombras: borde de 1 px.

## Accesibilidad

Un `h1` y un `main` por página, enlace «saltar al contenido», foco visible de 3 px, todos los campos con etiqueta visible, avisos con `role="alert"` o `role="status"`.
El editor del catálogo es un `<dialog>`: Escape cierra y devuelve el foco.

## Icono de la app instalada

Casa blanca sobre tinta (`public/favicon.svg`, `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png`). `theme_color` y `background_color` del manifiesto: `#f7f7f5`.
