# DESIGN.md — CRM de la agencia (`apps/agency-dashboard`)

Mismo estilo **«Resaltador»** que el panel del dueño (`apps/owner-panel/DESIGN.md`): papel claro, tinta casi negra y un amarillo solo para lo que pide atención.
Los valores viven en `src/styles/global.css`; las páginas usan clases y variables, nunca valores sueltos.

## Reglas

- Pensado para computador: menú lateral fijo desde 1024 px; debajo, menú desplegable. Debe verse bien también a 375 px.
- **El amarillo (`--color-mark`) es solo atención:** «Pago vencido», acciones que esperan por ti (`.btn-attention`). Nunca en todos los botones.
- Una acción principal por pantalla, en tinta (`.btn-primary`). El resto, `.btn`.
- Estado = punto + texto (`.tag`), sin pastillas de relleno. Nunca solo color.
- Borde de 1 px, sin sombras. Textos ≥ 12 px, toques ≥ 44 px, campos de 16 px.
- Botones con verbo («Guardar y seguir»), nunca «OK» ni «Enviar».

## Color y tipografía

`--color-ink #0f0f10` · `--color-ink-soft #55555a` · `--color-paper #f7f7f5` · `--color-panel #ffffff` · `--color-line #d6d6d1` · `--color-field-line #8d8d92` · `--color-mark #ffc933` · `--color-danger` / `ok` / `warn`.
Figtree (400/500/600) de archivo propio; no se pide nada a Google. Clases `.t-title` 24 · `.t-heading` 18 · `.t-meta` 12; cifras con `.num`.

## Componentes (`@layer components`)

`.btn` (+ `-primary`, `-attention`) · `.field` · `.label` · `.hint` · `.card` · `.list-frame` · `.band` (+ `-warn`, `-danger`) · `.tag` (+ `-attention`, `-muted`) · `.mark` · `.link`.
Movimiento: solo 100 y 150 ms, sin desplazamientos con movimiento reducido.
