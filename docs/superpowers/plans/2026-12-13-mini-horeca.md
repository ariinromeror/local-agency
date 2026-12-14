# Mini horeca (rubro Restaurante completo) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
>
> **Una fase = una ventana.** Cada ventana ejecuta SOLO su fase, termina con la «Prueba de conexión» de esa fase, anota en `BITACORA.md` y deja en «CONTINUAR AQUÍ» el prompt de la fase siguiente. Nunca empieces la fase siguiente en la misma ventana.

**Goal:** Que el dueño de un restaurante lleve todo su negocio (platos, costes, reservas, inventario, ventas, resumen y web) desde el panel del dueño, escribiendo cada dato una sola vez.

**Architecture:** Se construye sobre lo que ya hay: tablas `kitchen_*` en Supabase (lectura por miembro con RLS, escritura solo por owner-api con service_role mediante funciones SQL), rutas `/kitchen/*` en `apps/owner-api`, páginas Astro en `apps/owner-panel` con el patrón `*-calc.ts` (puro) / `*-data.ts` (llamadas) / `*-view.ts` (texto) / `*-app.ts` (DOM). Las cuentas que se usan en más de un sitio viven en UNA función SQL o en `packages/core`, nunca copiadas. La carta web reutiliza el mecanismo de boutique: espejo de cada plato en `catalog_items` (la web ya lee de ahí al construir y el order-worker da precio y «disponible» en vivo por `GET /catalog`).

**Tech Stack:** Supabase (Postgres, RLS, pgTAP), Cloudflare Workers (owner-api, order-worker, agency-api), Astro + TypeScript + Tailwind (owner-panel, web, agency-dashboard), Vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-mini-horeca-design.md` (aprobado por Arin).

## Global Constraints

- **Regla de diseño:** gente NO técnica; cada pantalla se entiende en 10 segundos. Sin jerga («margen», «stock», «FIFO», «SKU», «lote» NO aparecen en pantalla). Botones con verbo («Vender», «Compré», «Guardar reserva»).
- **Regla de conexión:** el dueño escribe cada dato una sola vez. Toda cifra que se muestra en dos sitios sale de la misma función.
- Dinero en céntimos enteros (`*_minor`). Moneda la del negocio.
- Cantidades de ingrediente en `kg`, `l`, `ud`, `numeric(12,3)`.
- «Hoy» y «mes» se calculan en el servidor con la zona horaria del negocio (`owner_memberships.timezone`, `dayInZone` de `@local-saas-engine/core/local-day`). El panel no calcula fechas propias salvo para mostrar.
- Escritura: solo owner-api (service_role) llamando funciones `security definer` que empiezan con `if coalesce(auth.role(), '') is distinct from 'service_role' then raise …`. Lectura: RLS `is_tenant_member(tenant_id)`.
- Cada tabla nueva lleva `tenant_id` y claves compuestas `(tenant_id, id)` para no mezclar negocios (como `kitchen_dish_items`).
- Migraciones nuevas con fecha `202612DD…`, una por fase; nunca editar migraciones ya aplicadas en producción (`20261213120000_mi_cocina.sql` ya está aplicada).
- Menú: todo lo nuevo va en el grupo «Mi cocina» de `apps/owner-panel/src/lib/nav-items.ts` (`onlyVertical: "restaurante"`).
- Fuera de alcance (no tocar): caja fiscal, Verifactu, mesas, camareros, pantalla de cocina, turnos, fichajes, cálculo de sueldos, predicciones, APPCC, facturas por foto, proveedores, avisos por WhatsApp.
- Al cerrar cada fase: `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm check:migrations` y las pruebas SQL (`supabase test db`, o el mismo comando con el que se pasó `supabase/tests/mi_cocina.sql`) en verde. Desplegar/aplicar migraciones solo con permiso de Arin.

## Decisiones que el diseño dejó al constructor (fijadas aquí)

**D1. Semáforo y precio sugerido** (función única `dishVerdict` en `packages/core/src/kitchen-verdict.ts`):

- `costeIngredientes` = suma(cantidad × precio del ingrediente), redondeado a céntimos.
- `reparto` = `ceil(gastosFijos / platosAlMes)`; si `platosAlMes` es 0 o null → `reparto = 0`.
- `costeTotal = costeIngredientes + reparto`; `teDeja = precio − costeTotal`.
- 🔴 `rojo` si `teDeja < 0`. 🟡 `amarillo` si `teDeja < 20 % del precio` (incluye 0). 🟢 `verde` si `teDeja ≥ 20 % del precio`.
- Precio sugerido (solo en amarillo y rojo): el precio que deja un 30 %: `costeTotal / 0.7`, redondeado **hacia arriba** al múltiplo de 50 céntimos. Ej.: costeTotal 640 → 914,3 → **950**.
- Plato con precio 0 y coste > 0 → rojo. Plato con precio 0 y coste 0 → amarillo con sugerencia null y texto «Ponle precio».

**D2. Gastos fijos del reparto:** todos los `kitchen_expenses` (luz, agua, gas, nominas, otros) del mes actual; si el mes actual no tiene ninguno, los del mes anterior (para que el día 1 no salga todo verde).

**D3. Platos al mes:** si el mes anterior tiene ventas reales (`kitchen_sales`, fase 3) → esa cantidad; si no → la estimación del dueño (`kitchen_settings.monthly_dishes_estimate`). Antes de la fase 3 solo existe la estimación.

**D4. Precio del ingrediente tras «Compré»:** el de la última compra (`total ÷ cantidad`, redondeado a céntimos). Un solo precio por ingrediente; el coste del plato y el semáforo se recalculan solos al leer.

**D5. Inventario:** cada compra es un lote con `remaining`. Vender consume del lote más antiguo primero. Nunca negativo: lo que falta se apunta en la venta (`shortage`) y la venta se registra igual.

**D6. «Agotado» en la web:** un plato está agotado si algún ingrediente suyo **con inventario llevado** (tiene al menos una compra anotada) no alcanza para una ración. Ingredientes sin compras nunca agotan (un restaurante que no usa inventario no ve todo agotado).

**D7. Carta web:** cada plato con `show_on_web = true` tiene un espejo en `catalog_items` con `sku = 'plato-' || dish_id`, `name`, `price_minor`, moneda del negocio, `active = not agotado`. El espejo lo escriben las mismas funciones SQL que cambian platos, compras y ventas (misma transacción). Crear, borrar u ocultar un plato lanza además la publicación (la misma función que el botón «Publicar»), salvo si ya hay una en curso; cambiar precio no necesita publicar (la web lo toma en vivo de `GET /catalog`).

**D8. «Gané» (igual en Hoy, Resumen y CRM, función SQL `kitchen_period_summary`):** `vendi` = suma de ventas; `costeIngredientes` = coste de ingredientes de lo vendido (precio del ingrediente en el momento de la venta, guardado en la venta); `gastos` = gastos fijos del periodo (en un día: `reparto × platos vendidos ese día`; en un mes: los `kitchen_expenses` del mes); `gane = vendi − costeIngredientes − gastos`. «Compré» se muestra aparte, como dato, no se resta.

**D9. Avisos de Hoy (máximo 3, en este orden):** 1) ingrediente que agota platos («Se acabó el arroz: 2 platos agotados»), 2) platos en rojo («La lasaña te hace perder dinero»), 3) reservas pendientes de confirmar hoy.

## Review Focus

1. **Toque por error en «Vender»:** el dueño vende un plato de más en pleno servicio → debe poder deshacerlo en 1 toque y los ingredientes vuelven a sus lotes. (Prueba en Tarea 3.3.)
2. **Restaurante sin inventario:** nunca anotó compras → la web no muestra nada agotado y Vender funciona igual. (Prueba en Tarea 5.1.)
3. **Inicio de mes:** el día 1 sin gastos ni ventas del mes → el semáforo usa el mes anterior y no salen todos los platos verdes. (Prueba en Tarea 1.1.)
4. **Pedido web de un plato cuyo precio cambió después de construir la web:** se cobra el precio vivo, y el pedido descuenta ingredientes solo al confirmarlo (no al recibirlo). (Prueba en Tarea 5.2.)
5. **Borrar un plato con ventas o reservas pasadas:** el resumen del mes no cambia (las ventas guardan nombre y precios del momento). (Prueba en Tarea 3.1.)

---

# FASE 1 — Simplificar y semáforo

**Conexión que cumple:** Gasto o nómina anotado → cambia el reparto → cambia el semáforo. Precio de ingrediente → coste del plato → color y precio sugerido.
**Prueba de conexión (al final):** en el panel, anoto un gasto de luz grande en `/gastos`, vuelvo a `/platos` y un plato pasa de 🟢 a 🟡/🔴 con precio sugerido; borro el gasto y vuelve a 🟢.

### Task 1.1: `dishVerdict` en core

**Files:**

- Create: `packages/core/src/kitchen-verdict.ts`, `packages/core/src/kitchen-verdict.test.ts`
- Modify: `packages/core/package.json` (export `./kitchen-verdict`, igual que `./local-day`)

**Interfaces:**

- Produces:
  - `type Light = "verde" | "amarillo" | "rojo"`
  - `type Verdict = { light: Light; ingredientsMinor: number; shareMinor: number; leavesMinor: number; suggestedMinor: number | null }`
  - `shareOfFixedCosts(fixedMinor: number, dishesPerMonth: number | null): number` (D1 reparto)
  - `dishVerdict(salePriceMinor: number, ingredientsMinor: number, shareMinor: number): Verdict` (D1)
  - `pickFixedCosts(currentMonthMinor: number, previousMonthMinor: number): number` (D2: actual si > 0, si no anterior)
  - `pickDishesPerMonth(previousMonthSales: number, estimate: number | null): number | null` (D3)

- [ ] **Step 1: Tests que fallan** — `kitchen-verdict.test.ts`:
  - `shareOfFixedCosts(30000, 1000) === 30`; `shareOfFixedCosts(1000, 3) === 334`; `shareOfFixedCosts(30000, 0) === 0`; `shareOfFixedCosts(30000, null) === 0`.
  - verde: `dishVerdict(1200, 500, 30)` → `{light:"verde", leavesMinor:670, suggestedMinor:null}`.
  - amarillo: `dishVerdict(1000, 800, 100)` → `light "amarillo"`, `leavesMinor 100`, `suggestedMinor 1300` (900/0.7 = 1285,7 → 1300).
  - rojo: `dishVerdict(800, 600, 280)` → `light "rojo"`, `leavesMinor -80`, `suggestedMinor 1300` (880/0.7 = 1257,1 → 1300).
  - borde 20 %: `dishVerdict(1000, 700, 100)` → `verde` (deja 200 = 20 %).
  - precio 0: `dishVerdict(0, 300, 0)` → `rojo`; `dishVerdict(0, 0, 0)` → `amarillo`, `suggestedMinor null`.
  - `pickFixedCosts(0, 50000) === 50000`; `pickFixedCosts(1200, 50000) === 1200`.
  - `pickDishesPerMonth(0, 900) === 900`; `pickDishesPerMonth(1500, 900) === 1500`; `pickDishesPerMonth(0, null) === null`.
- [ ] **Step 2:** `pnpm vitest run packages/core/src/kitchen-verdict.test.ts` → FAIL (módulo no existe).
- [ ] **Step 3:** Implementar las 4 funciones (puras, enteros; sugerido = `Math.ceil(costeTotal / 0.7 / 50) * 50`).
- [ ] **Step 4:** Mismo comando → PASS.
- [ ] **Step 5:** Commit `core: semáforo de platos (kitchen-verdict)`.

### Task 1.2: «Platos al mes» y datos del semáforo en la API

**Files:**

- Create: `supabase/migrations/20261214120000_kitchen_verdict.sql`, `supabase/tests/kitchen_verdict.sql`
- Modify: `apps/owner-api/src/kitchen.ts`, `apps/owner-api/src/kitchen-schema.ts`, `apps/owner-api/src/index.ts`, `apps/owner-api/src/kitchen.test.ts`, `apps/owner-api/src/kitchen-routes.test.ts`

**Interfaces:**

- Consumes: Task 1.1.
- Produces:
  - Tabla `kitchen_settings (tenant_id uuid pk → tenants, monthly_dishes_estimate integer null check (between 1 and 1000000), updated_at)`, RLS lectura miembro.
  - `GET /kitchen/settings` → `{ monthlyDishesEstimate: number | null }`; `PUT /kitchen/settings` body `{ monthlyDishesEstimate: number }` (entero 1…1 000 000, si no `400 invalid_kitchen`).
  - `GET /kitchen/verdicts` → `{ fixedCostsMinor, dishesPerMonth, askEstimate: boolean, dishes: [{ id, name, salePriceMinor, verdict: Verdict }] }`. `askEstimate = dishesPerMonth === null`. Usa `pickFixedCosts` con `expenseSummary` del mes actual y anterior (zona del negocio) y `pickDishesPerMonth(0, estimate)` (las ventas reales llegan en fase 3).

- [ ] **Step 1: Tests que fallan:** pgTAP `kitchen_verdict.sql`: miembro lee su fila de `kitchen_settings`, otro negocio no; `authenticated` no puede insertar. Vitest: `PUT /kitchen/settings` con `0`, `1.5`, `"900"` → 400; con `900` → 200 y `GET` devuelve `900`. `GET /kitchen/verdicts` con gasto de 30000 en el mes y estimación 1000 → plato de 1200 con ingredientes 500 sale `verde`, `shareMinor 30`. Sin estimación → `askEstimate: true`, `shareMinor 0`.
- [ ] **Step 2:** `pnpm vitest run apps/owner-api` y `supabase test db` → FAIL.
- [ ] **Step 3:** Migración + funciones en `kitchen.ts` (`getSettings`, `saveSettings`, `listVerdicts`) + rutas en `index.ts`.
- [ ] **Step 4:** Mismos comandos → PASS.
- [ ] **Step 5:** Commit `owner-api: platos al mes y semáforo`.

### Task 1.3: Pantalla Platos simplificada con semáforo

**Files:**

- Modify: `apps/owner-panel/src/pages/platos.astro`, `apps/owner-panel/src/lib/platos-app.ts`, `platos-data.ts`, `platos-view.ts`, `platos-view.test.ts`, `apps/owner-panel/src/lib/api.ts` (+ `api.test.ts`)

**Interfaces:**

- Consumes: `GET /kitchen/verdicts`, `GET|PUT /kitchen/settings`.
- Produces: `verdictLine(v: Verdict, currency: string): { icon: "🟢"|"🟡"|"🔴"; text: string; hint: string | null }` en `platos-view.ts`.

Pantalla (de arriba abajo): si `askEstimate`, una tarjeta única «¿Cuántos platos vendes al mes, más o menos?» con un número y «Guardar»; debajo la lista de platos con su línea de semáforo; tocar un plato abre su edición (la de hoy). Ingredientes pasan a una sección plegada «Mis ingredientes» al final (se editan igual que hoy). Nada de columnas de coste: solo la frase.

- [ ] **Step 1: Tests que fallan** (`platos-view.test.ts`):
  - verde 670 → `{icon:"🟢", text:"Te deja USD 6.70 por plato", hint:null}`.
  - amarillo → `text "Te deja USD 1.00 por plato"`, `hint "Ajustado: súbelo a USD 13.00"`.
  - rojo leaves −80 → `text "Pierdes USD 0.80 por plato"`, `hint "Súbelo a USD 13.00"`.
  - precio 0 sin coste → `hint "Ponle precio"`.
- [ ] **Step 2:** `pnpm vitest run apps/owner-panel/src/lib/platos-view.test.ts` → FAIL.
- [ ] **Step 3:** Implementar `verdictLine`, cargar `/kitchen/verdicts` en `platos-app.ts`, tarjeta de estimación, plegar ingredientes.
- [ ] **Step 4:** Tests → PASS; `pnpm --filter owner-panel typecheck` → sin errores.
- [ ] **Step 5:** Commit `panel: Platos con semáforo`.

### Task 1.4: Gastos simplificado

**Files:** Modify `apps/owner-panel/src/pages/gastos.astro`, `gastos-app.ts`, `gastos-view.ts`, `gastos-view.test.ts`.

Añadir un gasto = elegir tipo con 5 botones grandes con icono (Luz, Agua, Gas, Nóminas, Otros) + importe + «Guardar»; la fecha queda en hoy (se puede cambiar, pero no se pide). Arriba: total del mes en grande. Debajo: «Esto reparte USD X en cada plato» (de `GET /kitchen/verdicts`, campo `fixedCostsMinor` y `dishesPerMonth`; si `dishesPerMonth` es null, enlace «Dime cuántos platos vendes» a `/platos`).

- [ ] **Step 1:** Test `shareText(fixedMinor, dishesPerMonth, currency)` → `"Esto reparte USD 0.30 en cada plato"`; con `null` → `null`.
- [ ] **Step 2:** FAIL → **Step 3:** implementar → **Step 4:** PASS.
- [ ] **Step 5:** Commit `panel: Gastos más simple`.

### Task 1.5: Prueba de conexión de la fase 1

- [ ] Test de integración en `apps/owner-api/src/kitchen-routes.test.ts`: estimación 10 platos/mes, plato 1200 con ingredientes 500 (🟢) → `POST /kitchen/expenses` 50000 (reparto 5000) → `GET /kitchen/verdicts` el plato pasa de `verde` a `rojo` con `suggestedMinor` no nulo; `DELETE` el gasto → vuelve a `verde`.
- [ ] Con permiso de Arin: aplicar la migración (`ops/apply-migrations.mjs`), desplegar owner-api y panel (rama de producción `phase/3-sheets-catalog`, ver bitácora) y pedir a Arin la prueba en pantalla del encabezado de la fase.
- [ ] Bitácora + «CONTINUAR AQUÍ» con el prompt de la fase 2.

---

# FASE 2 — Reservas (panel)

**Conexión que cumple:** una reserva se escribe una vez y aparece en la lista del día (y, en la fase 4, en «Hoy»; en la fase 5, también llega desde la web por el mismo camino).
**Prueba de conexión:** creo una reserva para hoy en `/reservas`, la marco «Llegó» y al recargar sigue con su estado; desde otro negocio no se ve.

### Task 2.1: Tabla y funciones de reservas

**Files:** Create `supabase/migrations/20261215120000_kitchen_reservations.sql`, `supabase/tests/kitchen_reservations.sql`.

**Interfaces — Produces:**

- Tabla `kitchen_reservations (id, tenant_id, name text 1..80, phone text 6..20, day date, time text check ~ '^([01]\d|2[0-3]):[0-5]\d$', people int 1..50, status text in ('pendiente','confirmada','llego','cancelada') default 'pendiente', note text ≤200 null, source text in ('panel','web') default 'panel', created_at, updated_at)`, índice `(tenant_id, day, time)`, RLS lectura miembro.
- `save_kitchen_reservation(p_tenant, p_id uuid null, p_name, p_phone, p_day, p_time, p_people, p_note, p_source) returns jsonb` → `{status:'saved', id}` | `{status:'not_found'}`. Una reserva nueva desde el panel nace `confirmada`; desde la web, `pendiente`.
- `set_kitchen_reservation_status(p_tenant, p_id, p_status) returns jsonb`.

- [ ] **Step 1:** pgTAP: miembro lee, ajeno no; `authenticated` no ejecuta las funciones; hora `25:00` falla; panel → `confirmada`, web → `pendiente`.
- [ ] **Step 2:** FAIL → **Step 3:** migración → **Step 4:** PASS → **Step 5:** commit `db: reservas`.

### Task 2.2: Rutas de reservas

**Files:** Modify `apps/owner-api/src/kitchen-schema.ts` (+test), `kitchen.ts` (+test), `index.ts`, `kitchen-routes.test.ts`.

**Interfaces — Produces:** `GET /kitchen/reservations?day=YYYY-MM-DD` (sin `day` = hoy en la zona del negocio) → `{ day, reservations: Reservation[] }` ordenadas por hora; `POST /kitchen/reservations`; `PUT /kitchen/reservations/:id`; `PUT /kitchen/reservations/:id/status` body `{status}`. `type Reservation = { id, name, phone, day, time, people, status, note, source }`. `parseReservationInput(raw): ReservationInput` (teléfono: se quitan espacios; se aceptan `+` y dígitos).

- [ ] **Step 1:** Tests: `people: 0` y `51` → 400 `invalid_kitchen` campo `people`; `time: "9:5"` → 400; sin `day` devuelve el día del negocio (zona `Europe/Madrid`, `now` fijo a las 23:30 UTC del 31-dic → `day` del 1-ene).
- [ ] **Step 2–4:** FAIL → implementar → PASS. **Step 5:** commit `owner-api: reservas`.

### Task 2.3: Pantalla Reservas

**Files:** Create `apps/owner-panel/src/pages/reservas.astro`, `src/lib/reservas-data.ts`, `reservas-view.ts`, `reservas-view.test.ts`, `reservas-app.ts`. Modify `nav-items.ts` (+test: clave `reservas` en «Mi cocina», `href "/reservas"`), `markup-contract.test.ts` si lista páginas.

Pantalla: arriba «‹ Hoy, sábado 14 ›» para cambiar de día; botón grande «Nueva reserva» (nombre, teléfono, hora, personas; el día es el que se está viendo). Lista: «21:00 · Ana · 4 personas» + estado como chip de color; tocar el chip abre 3 botones: «Llegó», «Confirmar», «Cancelar». Tocar el teléfono llama (`tel:`). Vacío: «No hay reservas este día».

- [ ] **Step 1:** Test `reservationLine(r)` → `"21:00 · Ana · 4 personas"` (y `"1 persona"`); `statusChip("llego")` → `{label:"Llegó", tone:"ok"}`; los 4 estados.
- [ ] **Step 2–4:** FAIL → implementar → PASS + typecheck. **Step 5:** commit `panel: Reservas`.

### Task 2.4: Prueba de conexión de la fase 2

- [ ] Test de rutas: `POST` reserva → `PUT …/status llego` → `GET ?day=` la devuelve con `status: "llego"`.
- [ ] Con permiso: aplicar migración, desplegar, Arin prueba en pantalla. Bitácora + prompt de la fase 3.

---

# FASE 3 — Inventario, compras y Vender

**Conexiones que cumple:** Compra anotada → inventario → precio del ingrediente → coste del plato → semáforo. Venta (toque en «Vender») → descuenta ingredientes → «qué comprar». Ventas reales → «platos al mes» (D3).
**Prueba de conexión:** anoto «Compré 5 kg de arroz por 10» → el plato con arroz cambia su línea del semáforo; toco «Vender» en ese plato 3 veces → «Lo que tengo» baja el arroz; «Deshacer» devuelve 1 ración.

### Task 3.1: Tablas y funciones de compras y ventas

**Files:** Create `supabase/migrations/20261216120000_kitchen_inventory.sql`, `supabase/tests/kitchen_inventory.sql`.

**Interfaces — Produces:**

- `kitchen_ingredients` + columna `min_quantity numeric(12,3) null` («avísame cuando queden…»).
- `kitchen_purchases (id, tenant_id, ingredient_id fk compuesta, quantity numeric(12,3) >0, remaining numeric(12,3) ≥0 ≤ quantity, total_minor int ≥0, bought_on date, created_at)`.
- `kitchen_sales (id, tenant_id, dish_id uuid null on delete set null, dish_name text, qty int 1..100, unit_price_minor int, ingredients_cost_minor int, source text in ('panel','web'), order_id uuid null, shortage jsonb not null default '[]', sold_on date, created_at)`. Guarda nombre y precios del momento (Review Focus 5).
- `kitchen_sale_draws (sale_id fk on delete cascade, purchase_id, quantity)` — de qué compra salió cada cosa (para deshacer).
- `record_kitchen_purchase(p_tenant, p_ingredient, p_quantity, p_total_minor, p_day) returns jsonb` → crea la compra y pone `kitchen_ingredients.price_minor = round(total / quantity)` (D4).
- `sell_kitchen_dish(p_tenant, p_dish, p_qty, p_source, p_order uuid null, p_day date) returns jsonb` → `{status:'sold', sale_id, shortage:[{ingredient, missing}]}`. Consume lotes por `bought_on, created_at` ascendente (D5); nunca deja `remaining < 0`; ingredientes sin compras no consumen ni cuentan como faltantes (D6).
- `undo_kitchen_sale(p_tenant, p_sale) returns jsonb` → devuelve cada `draw` a su compra y borra la venta.
- Vista `kitchen_stock` (security_invoker): `tenant_id, ingredient_id, tracked boolean, on_hand numeric`.

- [ ] **Step 1: pgTAP que falla:**
  - Compra 5 kg por 1000 → precio del ingrediente 200.
  - Dos compras (2 kg viejo, 3 kg nuevo); vender un plato que usa 2,5 kg → la vieja queda en 0 y la nueva en 2,5.
  - Vender con 1 kg y receta de 2,5 → `remaining` nunca negativo, `shortage` = `[{ingredient: 'Arroz', missing: 1.5}]`, la venta existe.
  - Ingrediente sin compras → venta sin `shortage`.
  - `undo_kitchen_sale` → `remaining` vuelve exacto y la venta desaparece.
  - Borrar el plato → la venta sigue con `dish_name` y `unit_price_minor`.
  - Ajeno no lee; `authenticated` no ejecuta funciones.
- [ ] **Step 2–4:** FAIL → migración → PASS. **Step 5:** commit `db: compras, inventario y ventas`.

### Task 3.2: Rutas

**Files:** Modify `kitchen-schema.ts`, `kitchen.ts`, `index.ts` (+ tests).

**Interfaces — Produces:**

- `POST /kitchen/purchases` `{ingredientId, quantity, totalMinor}` (día = hoy del negocio).
- `GET /kitchen/stock` → `{ items: [{ ingredientId, name, unit, tracked, onHand, minQuantity, toBuy: boolean }] }`; `toBuy = tracked && (onHand <= (minQuantity ?? 0) || onHand < cantidad de una ración del plato que más lo usa)`.
- `PUT /kitchen/ingredients/:id/min` `{minQuantity: number|null}`.
- `POST /kitchen/sales` `{dishId, qty}` (por defecto 1) → `{saleId, shortage}`; `DELETE /kitchen/sales/:id` (deshacer).
- `listVerdicts` (Task 1.2) pasa a usar `pickDishesPerMonth(ventas del mes anterior, estimación)`.

- [ ] **Step 1:** Tests: `qty: 0` → 400; `GET /kitchen/stock` marca `toBuy` cuando `onHand` = 0,4 y `minQuantity` 0,5; con 10 ventas el mes anterior `dishesPerMonth = 10` y `askEstimate false`.
- [ ] **Step 2–4:** FAIL → implementar → PASS. **Step 5:** commit `owner-api: compras, inventario y vender`.

### Task 3.3: Pantallas «Vender» y «Compras»

**Files:** Create `apps/owner-panel/src/pages/vender.astro`, `compras.astro`; `src/lib/vender-{data,view,app}.ts`, `compras-{data,view,app}.ts` y sus `*-view.test.ts`. Modify `nav-items.ts` (+test): orden del grupo «Mi cocina» = Vender, Platos, Compras, Reservas, Gastos.

- **Vender:** cuadrícula de botones grandes, uno por plato (nombre + precio). Un toque = vendido: el botón parpadea, sube su contador de hoy y aparece abajo «Vendido: Paella · Deshacer» durante 8 s. Si hubo faltante: «Vendido. Ojo: falta arroz». Nada más en la pantalla.
- **Compras:** dos pestañas: «Lo que tengo» (lista con cantidad, en rojo lo que hay que comprar) y «Qué comprar» (solo los `toBuy`). Botón grande «Compré»: ingrediente, cuánto (acepta g/ml como en Platos), cuánto pagué → Guardar.

- [ ] **Step 1: Tests que fallan:** `saleToast({dishName:"Paella", shortage:[]})` → `"Vendido: Paella"`; con faltante de Arroz → `"Vendido. Ojo: falta Arroz"`; `stockLine({name:"Arroz", onHand:2.5, unit:"kg"})` → `"Arroz · 2,5 kg"`; `stockLine` con `tracked:false` → `"Arroz · sin contar"`. Test del ciclo deshacer en `vender-app` con fetch falso: toque → `POST /kitchen/sales`; «Deshacer» → `DELETE /kitchen/sales/:id` y el contador vuelve (Review Focus 1).
- [ ] **Step 2–4:** FAIL → implementar → PASS + typecheck. **Step 5:** commit `panel: Vender y Compras`.

### Task 3.4: Prueba de conexión de la fase 3

- [ ] Test de rutas encadenado: `POST /kitchen/purchases` → `GET /kitchen/verdicts` cambia `ingredientsMinor` del plato → `POST /kitchen/sales` ×3 → `GET /kitchen/stock` baja `onHand` → `DELETE` una venta → sube.
- [ ] Con permiso: migración + despliegue; Arin prueba en pantalla. Bitácora + prompt de la fase 4.

---

# FASE 4 — Hoy y resumen del mes

**Conexiones que cumple:** Ventas, gastos, compras y reservas ya escritos se resumen solos; un gasto nuevo cambia «Gané». El mismo cálculo servirá al CRM (fase 6).
**Prueba de conexión:** vendo 2 platos y anoto un gasto → «Hoy» y «Resumen del mes» cambian sus cifras sin escribir nada más.

### Task 4.1: `kitchen_period_summary` (una sola fuente)

**Files:** Create `supabase/migrations/20261217120000_kitchen_summary.sql`, `supabase/tests/kitchen_summary.sql`.

**Interfaces — Produces:** `kitchen_period_summary(p_tenant uuid, p_from date, p_to date) returns jsonb` (`security definer`, ejecutable por `service_role` solamente) → `{soldMinor, dishesSold, ingredientsCostMinor, expensesMinor, boughtMinor, earnedMinor, reservations}` según D8. Para un solo día `expensesMinor = shareOfFixedCosts(D2, D3) × dishesSold` (misma regla que core; se repite en SQL y lo fija la prueba con los mismos números que Task 1.1).

- [ ] **Step 1:** pgTAP: mes con ventas 3×1200 (ingredientes 500 c/u) y gasto 30000 → `soldMinor 3600`, `ingredientsCostMinor 1500`, `expensesMinor 30000`, `earnedMinor −27900`; compras 1000 → `boughtMinor 1000` sin cambiar `earnedMinor`; reservas canceladas no cuentan.
- [ ] **Step 2–4:** FAIL → PASS. **Step 5:** commit `db: resumen de cocina`.

### Task 4.2: Rutas Hoy y Resumen

**Files:** Modify `kitchen.ts`, `index.ts` (+ tests).

**Interfaces — Produces:** `GET /kitchen/today` → `{ day, summary, reservations: Reservation[] (hoy, no canceladas), alerts: Alert[] (máx. 3, D9) }`, `type Alert = { kind: "sin-ingrediente" | "plato-rojo" | "reserva-pendiente"; text: string; href: string }`. `GET /kitchen/month?month=YYYY-MM` → `{ month, summary }` (usa `parseMonth`).

- [ ] **Step 1:** Tests: 5 posibles avisos → devuelve 3 en el orden de D9; sin nada → `alerts: []`.
- [ ] **Step 2–4:** FAIL → PASS. **Step 5:** commit `owner-api: hoy y resumen`.

### Task 4.3: Pantallas Hoy y Resumen

**Files:** Create `src/lib/hoy-{data,view,app}.ts` (+test), `src/pages/resumen.astro`, `src/lib/resumen-{data,view,app}.ts` (+test). Modify `src/pages/index.astro` (si el rubro es `restaurante`, la portada es «Hoy»; las demás tiendas no cambian), `nav-items.ts` (+test: «Resumen» en «Mi cocina»).

- **Hoy:** 3 cifras grandes («Vendí», «Gané», «Reservas»), hasta 3 avisos tocables, lista corta de reservas de hoy, botón grande «Vender».
- **Resumen del mes:** «‹ diciembre 2026 ›», tres cifras: Vendí, Gasté, Gané (verde si ≥ 0, rojo si < 0), y debajo, pequeño, «Compré: X».

- [ ] **Step 1:** Tests: `bigNumbers(summary, "USD")` → `[{label:"Vendí", value:"USD 36.00"}, {label:"Gané", value:"-USD 279.00", tone:"bad"}, …]`; una tienda boutique no ve «Hoy» en `/` (test de `nav-items`/portada según `template_id`).
- [ ] **Step 2–4:** FAIL → PASS + typecheck. **Step 5:** commit `panel: Hoy y Resumen`.

### Task 4.4: Prueba de conexión de la fase 4

- [ ] Test de rutas: `POST /kitchen/sales` ×2 + `POST /kitchen/expenses` → `GET /kitchen/today` y `GET /kitchen/month` reflejan los nuevos totales.
- [ ] Con permiso: migración + despliegue; Arin prueba. Bitácora + prompt de la fase 5.

---

# FASE 5 — Web conectada

**Conexiones que cumple:** Plato ↔ carta de la web (precio y quitar, sin tocar nada más). Venta web → descuenta ingredientes → «agotado» en la web. Reserva desde la web → lista de Reservas.
**Prueba de conexión:** cambio el precio de un plato en el panel y la carta lo muestra al recargar; vendo hasta acabar un ingrediente y el plato sale «Agotado» en la web; hago una reserva en la web y aparece «pendiente» en `/reservas`.

> Antes de empezar: leer cómo boutique llega a la web (`apps/web/src/lib/panel-catalog.ts`, `apps/web/src/lib/live-catalog.ts`, `apps/order-worker/src/panel-catalog.ts`, función `panel_store_catalog` y `confirm_order` en `supabase/migrations/20261117120000_option_stock.sql`) y reutilizarlo tal cual (D7).

### Task 5.1: Espejo plato → `catalog_items` y «agotado»

**Files:** Create `supabase/migrations/20261218120000_kitchen_web.sql`, `supabase/tests/kitchen_web.sql`.

**Interfaces — Produces:**

- `kitchen_dishes` + `show_on_web boolean not null default true`.
- Función interna `kitchen_sync_dish_to_catalog(p_tenant, p_dish)`: upsert/borra `catalog_items` con `sku 'plato-'||id`, categoría «Platos», `active = show_on_web and not agotado (D6)`; si `show_on_web` es false, borra el espejo.
- Llamada desde `save_kitchen_dish`, borrar plato, `record_kitchen_purchase`, `sell_kitchen_dish`, `undo_kitchen_sale` (para cada plato que usa los ingredientes tocados). Migración de datos: crear el espejo de los platos que ya existen.

- [ ] **Step 1: pgTAP:** guardar plato 1200 → `catalog_items` con `sku 'plato-…'`, `price_minor 1200`, `active true`; cambiar precio a 1300 → espejo 1300; vender hasta dejar el arroz en 0 → `active false`; comprar arroz → `active true`; ingrediente nunca comprado → `active true` siempre (Review Focus 2); `show_on_web false` → espejo borrado; borrar plato → espejo borrado; `panel_store_catalog` devuelve el plato.
- [ ] **Step 2–4:** FAIL → PASS. **Step 5:** commit `db: la carta sale de Platos`.

### Task 5.2: Pedidos web descuentan ingredientes

**Files:** Same migration (nueva versión de `confirm_order` con `create or replace`), `supabase/tests/kitchen_web.sql`.

**Interfaces:** `confirm_order` llama, por cada `order_items` con `sku like 'plato-%'`, a `sell_kitchen_dish(p_tenant, id, qty, 'web', order_id, día del negocio)` con el precio de la línea del pedido.

- [ ] **Step 1: pgTAP:** pedido de 2 paellas creado (`create_order`) → aún no hay venta; `confirm_order` → 2 ventas `source 'web'` con `unit_price_minor` del pedido (precio vivo, no el del build) y lotes descontados (Review Focus 4); confirmar dos veces no duplica.
- [ ] **Step 2–4:** FAIL → PASS. **Step 5:** commit `db: pedidos web descuentan ingredientes`.

### Task 5.3: Publicar solo al crear, borrar u ocultar platos

**Files:** Modify `apps/owner-api/src/kitchen.ts`, `index.ts` (+ tests), `apps/owner-panel/src/pages/platos.astro` + `platos-app.ts` (interruptor «Se ve en la web»).

**Interfaces:** tras `POST /kitchen/dishes`, `DELETE /kitchen/dishes/:id` o cambio de `showOnWeb`, owner-api llama a la misma función que usa `POST /publish` (`publish.ts`), ignorando `in_progress`. `PUT` que solo cambia precio o receta no publica.

- [ ] **Step 1:** Tests con fetch falso: crear plato → 1 llamada al workflow; cambiar precio → 0 llamadas; publicación en curso → no falla.
- [ ] **Step 2–4:** FAIL → PASS. **Step 5:** commit `owner-api: la carta se publica sola`.

### Task 5.4: Domicilio

**Files:** revisar `apps/web` checkout y `packages/core/src/checkout-fields.ts`.

- [ ] **Step 1:** Comprobar si el checkout pide dirección cuando el pedido es «Entrega cerca». Si ya la pide: test que lo fije (`checkout-fields` con opción de entrega → campo dirección obligatorio). Si no: añadir el campo dirección obligatorio solo para entrega, con su test.
- [ ] **Step 2–4:** FAIL → PASS. **Step 5:** commit `web: dirección para domicilio`.

### Task 5.5: Reservas desde la web

**Files:** Modify `apps/order-worker/src/handler.ts` (+test), create `apps/order-worker/src/reservation.ts` (+test); Create `apps/web/src/pages/reservar.astro` + `apps/web/src/lib/reservation-form.ts` (+test); enlace «Reservar» en `SiteHeader.astro` solo si el rubro es `restaurante`.

**Interfaces:** `POST /reservations` en order-worker, mismo control anti-bots (Turnstile) y mismos límites que `POST /orders/telegram-ops`; valida con las mismas reglas que `parseReservationInput` (moverla a `packages/core/src/reservation-input.ts` y que la usen owner-api y order-worker, una sola vez) y llama a `save_kitchen_reservation(..., 'web')`. Respuesta al cliente: «¡Listo! El restaurante te confirmará la reserva.»

- [ ] **Step 1:** Tests: sin Turnstile → 403; negocio que no es restaurante → 404; datos válidos → 201 y la reserva queda `pendiente`, `source 'web'`; formulario: día pasado → error «Elige hoy o un día que venga».
- [ ] **Step 2–4:** FAIL → PASS. **Step 5:** commit `web: reservas desde la web`.

### Task 5.6: Prueba de conexión de la fase 5

- [ ] Con permiso de Arin: migración + despliegue de owner-api, order-worker, web y panel.
- [ ] Arin (o Playwright con su permiso) hace las 3 pruebas del encabezado en un restaurante de prueba. Bitácora + prompt de la fase 6.

---

# FASE 6 — Ficha en el CRM (solo lectura)

**Conexión que cumple:** Panel del dueño → ficha de solo lectura en el CRM, con las mismas cifras que «Resumen del mes».
**Prueba de conexión:** vendo un plato en el panel; en el CRM la ficha de ese restaurante muestra el mismo «Vendió» y «Ganó» que el Resumen del mes.

### Task 6.1: «Última vez que entró»

**Files:** Create `supabase/migrations/20261219120000_owner_last_seen.sql` (+ test); Modify `apps/owner-api/src/auth.ts` (+test).

**Interfaces:** `tenant_members.last_seen_at timestamptz null` (o la tabla de membresía que use `owner_memberships`); owner-api lo actualiza como mucho una vez por hora por usuario (función `touch_owner_last_seen(p_user, p_tenant)`, service_role).

- [ ] **Step 1:** Tests: dos peticiones en 10 min → 1 escritura; tras 61 min → 2.
- [ ] **Step 2–4:** FAIL → PASS. **Step 5:** commit `owner-api: última entrada del dueño`.

### Task 6.2: Ruta y ficha del CRM

**Files:** Create `apps/agency-api/src/restaurant-card.ts` (+test); Modify `apps/agency-api/src/index.ts` (+test); `apps/agency-dashboard/src/lib/detail-app.ts` y su página de detalle.

**Interfaces:** `GET /tenants/:id/restaurant` (detrás de Cloudflare Access como el resto) → `{ soldMinor, earnedMinor, reservations, lastSeenAt }` del mes actual, llamando a `kitchen_period_summary` (Task 4.1, NO recalcular). Negocio que no es restaurante → 404. La ficha solo se pinta si el rubro es `restaurante`: 4 datos («Vendió este mes», «Ganó este mes», «Reservas del mes», «Entró por última vez: hace 2 días») y el acceso «Entrar a ayudar» reutilizando `owner-access-panel` que ya existe. Sin botones de edición.

- [ ] **Step 1:** Tests: con resumen falso `{soldMinor:3600, earnedMinor:-27900, reservations:2}` → la ruta devuelve esas cifras tal cual; boutique → 404; `lastSeenText` → «hace 2 días» / «nunca».
- [ ] **Step 2–4:** FAIL → PASS + typecheck. **Step 5:** commit `crm: ficha del restaurante`.

### Task 6.3: Prueba de conexión de la fase 6 (y cierre)

- [ ] Test: mismo tenant y mes → `GET /kitchen/month` (owner-api) y `GET /tenants/:id/restaurant` (agency-api) dan el mismo `soldMinor` y `earnedMinor`.
- [ ] Con permiso: migración + despliegue de agency-api y CRM; Arin entra al CRM y lo comprueba.
- [ ] Revisión final de toda la rama (superpowers:requesting-code-review). Bitácora; «CONTINUAR AQUÍ» queda con la lista «Para después» del diseño.
