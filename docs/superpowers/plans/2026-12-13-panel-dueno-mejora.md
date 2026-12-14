# Mejora del panel del dueño — plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Panel del restaurante rápido y fácil: velocidad, menú plano, pantalla Ingredientes (inventario + lista de la compra), Platos en tabla con ingredientes escritos dentro y Reservas con semana y calendario.

**Architecture:** Panel estático Astro (`apps/owner-panel`) que llama a `owner-api` (Cloudflare Worker, `apps/owner-api`), que llama a Supabase con service_role mediante funciones SQL. Cálculos puros en `packages/core` (los usan API y panel) y en `src/lib/*-view.ts` / `*-calc.ts` del panel, con pruebas vitest. SQL con pruebas en `supabase/tests/*.sql`.

**Tech Stack:** Astro 5 (estático), TypeScript, vitest, Cloudflare Workers/Pages (wrangler), Supabase Postgres, pnpm.

**Spec:** `docs/superpowers/specs/2026-12-13-panel-dueno-mejora-design.md` (leerlo entero antes de cada paso).

## Cómo se ejecuta (regla de Arin)

**Una ventana = un paso.** Cada paso termina con: verificación en verde, commit, entrada en `BITACORA.md` y prompt del paso siguiente en «CONTINUAR AQUÍ». Nunca empezar el paso siguiente en la misma ventana. **Aplicar migraciones y desplegar: preguntar antes a Arin, siempre** (ver incidente de la Fase 5). Rama: `mini-horeca-fase-1` (la actual).

## Global Constraints

- Verificación de cada paso: `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm knip`, `pnpm format:check` y `pnpm check:migrations` en verde (desde la raíz).
- Cada prueba nueva se ve fallar antes de escribir el código.
- Textos en español sencillo; nunca «merma», «escandallo», «par», «stock» en pantalla. Botones empiezan por verbo salvo los nombres de pantalla.
- Comida < 17:00 ≤ cena. Aprovecho 1–100, defecto 100. Lista de la compra: entra si se lleva y Tengo ≤ Mínimo; sugerido = 2 × Mínimo − Tengo.
- Funciones SQL: `security definer`, `set search_path = ''`, solo `service_role` (mismo patrón que `20261216120000_kitchen_inventory.sql`).
- Vista a 375 px sin desbordar la página. Tiendas no restaurante: sin cambios visibles salvo la velocidad.
- Despliegue del panel: `cd apps/owner-panel && pnpm run deploy:pages`. owner-api: `cd apps/owner-api && pnpm exec wrangler deploy`. Migraciones: `node ops/apply-migrations.mjs` (sin `--help`: aplica).

## Review Focus

1. Caché del móvil con otra cuenta: tras «Salir» y entrar con otro usuario no debe verse nada del negocio anterior → prueba en Tarea 1.1.
2. Ingrediente sin precio o con aprovecho < 100 al vender, en la web y en el semáforo: nunca error, coste 0 para el que falta → pruebas KY en Tarea 3.1 y core en 3.2.
3. Lista de la compra marcada y «Ya compré» sin red o con error: lo marcado no se pierde → prueba en Tarea 5.1.
4. Semana que cruza mes o año (29 dic – 4 ene) y el «hoy» del negocio, no del móvil → prueba en Tarea 7.2.
5. Cantidades escritas a mano: «0,5 kg», «200g», «1.5 kg», «2», «tomate 2 kg», «Tomate cherry 250 g» → prueba en Tarea 5.1 (`parseWritten`).

---

## Paso 1 — Velocidad en el panel y menú plano

### Tarea 1.1: Lecturas guardadas en el móvil

**Files:**

- Create: `apps/owner-panel/src/lib/read-cache.ts`, `apps/owner-panel/src/lib/read-cache.test.ts`
- Modify: `apps/owner-panel/src/lib/session.ts` (`signOut` borra la caché), `apps/owner-panel/src/lib/shell.ts` (`loadMe` usa la caché)

**Interfaces:**

- Produces: `cachedGet<T>(path: string, onData: (data: T, fresh: boolean) => void, deps?: CacheDeps): Promise<void>` — llama a `onData(guardado, false)` al momento si hay algo guardado y luego `onData(nuevo, true)`; si la red falla y había guardado, no lanza; si no había, lanza el error de `ownerFetch`. `clearReadCache(storage?: Storage): void`. Clave: `panel-cache:v1:<userId>:<path>` (userId = `session.user.id` de supabase-js, leído en local).

- [ ] **Step 1: Pruebas** en `read-cache.test.ts` con `Storage` y `ownerFetch` falsos:
  - `entrega lo guardado y luego lo nuevo` → llamadas `[(A,false),(B,true)]`.
  - `sin nada guardado solo entrega lo nuevo` → `[(B,true)]`.
  - `otra cuenta no ve lo guardado` → guardado con userId `u1`, sesión `u2` → solo `[(B,true)]`.
  - `clearReadCache borra solo claves panel-cache:` → otra clave sobrevive.
  - `sin red con guardado no lanza; sin guardado lanza offline`.
- [ ] **Step 2:** `pnpm exec vitest run apps/owner-panel/src/lib/read-cache.test.ts` → FAIL (módulo no existe).
- [ ] **Step 3:** Implementar; `signOut` llama a `clearReadCache()`; `loadMe` expone `loadMeCached(onMe)` sobre `cachedGet("/me", …)` manteniendo `loadMe()` para quien lo use.
- [ ] **Step 4:** Misma orden → PASS.
- [ ] **Step 5:** Commit `panel: lecturas guardadas en el móvil`.

### Tarea 1.2: Pantallas al instante y datos a la vez que `/me`

**Files:**

- Modify: `load()` de `hoy-app.ts`, `vender-app.ts`, `platos-app.ts`, `compras-app.ts`, `reservas-app.ts`, `gastos-app.ts`, `resumen-app.ts`, `orders-app.ts`, `home-app.ts` (en `apps/owner-panel/src/lib/`)

**Interfaces:** Consumes `cachedGet`, `loadMeCached` (1.1).

- [ ] **Step 1:** Prueba en `apps/owner-panel/src/lib/panel-common.test.ts`: `loadScreen pide /me y los datos a la vez` — con fetch falso que registra el orden de inicio, ambas peticiones empiezan antes de que termine ninguna.
- [ ] **Step 2:** Correr → FAIL.
- [ ] **Step 3:** Añadir en `panel-common.ts` `loadScreen<T>(paths: string[], onData: (me: Me, data: T[], fresh: boolean) => void): Promise<void>` (Promise.all de `/me` y cada `path` vía `cachedGet`; `onData` se llama con guardado y luego con fresco). Usarlo en cada `load()` listado. Con datos guardados, no mostrar «Cargando…».
- [ ] **Step 4:** PASS + `pnpm test` del panel.
- [ ] **Step 5:** Commit `panel: datos a la vez que /me y pantalla al instante`.

### Tarea 1.3: Sin salto de dirección y precarga

**Files:** Modify `apps/owner-panel/astro.config.mjs`; Test `apps/owner-panel/src/lib/headers-contract.test.ts` (o nueva `build-config.test.ts`).

- [ ] **Step 1:** Prueba `build sin barra final y con precarga`: importa la config y comprueba `build.format === "file"` y `prefetch.prefetchAll === true` con `defaultStrategy: "hover"`; y en `NavMenu.astro` los enlaces llevan `data-astro-prefetch="viewport"` (en el móvil no hay «pasar el ratón»).
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Poner `build: { format: "file" }` y `prefetch: { prefetchAll: true, defaultStrategy: "hover" }`. Comprobar que `pnpm --filter @local-saas-engine/owner-panel build` genera `dist/platos.html`.
- [ ] **Step 4:** PASS.
- [ ] **Step 5:** Commit `panel: sin reenvío /x → /x/ y precarga`.

### Tarea 1.4: Menú plano del restaurante

**Files:** Modify `apps/owner-panel/src/lib/nav-items.ts`, `nav-items.test.ts`, `src/components/NavMenu.astro`, `src/lib/shell.ts`.

**Interfaces:** Produces `NavGroup.hideForVertical?: string`; atributo `data-hide-vertical` que `initShell` esconde cuando coincide con el rubro.

- [ ] **Step 1:** Prueba en `nav-items.test.ts`: `restaurante ve una sola lista en orden` → aplicando `onlyVertical/hideForVertical` para `"restaurante"`, las etiquetas visibles son exactamente `["Hoy","Vender","Reservas","Platos","Compras","Gastos","Resumen","Pedidos","Mi tienda","Ajustes"]` («Compras» pasa a «Ingredientes» en el Paso 4); y `otra tienda ve el menú de siempre` (las 13 de antes menos las de «Mi cocina»).
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Un grupo nuevo `onlyVertical: "restaurante"` con esas 10 entradas (Hoy → `/hoy`) y `hideForVertical: "restaurante"` en los demás grupos; `initShell` trata `[data-hide-vertical]`. Si «Mi tienda» necesita «Publicar» para llegar a la web, añadir dentro de `mi-tienda.astro` el botón de publicar (comprobar en `mi-tienda-app.ts`).
- [ ] **Step 4:** PASS.
- [ ] **Step 5:** Commit `panel: menú plano para restaurante`.

### Tarea 1.5: Cierre del paso 1

- [ ] Verificación global (Global Constraints) en verde.
- [ ] Pedir permiso a Arin y desplegar el panel. Comprobar `curl -sI https://panel.mimbri.com/platos` → 200 sin 30x.
- [ ] Medir como en la auditoría (usuario `prueba-a`, sin mostrar claves) y anotar antes/después en la bitácora.

## Paso 2 — Velocidad en el servidor y páginas guardadas

### Tarea 2.1: owner-api más cerca y sesión más rápida

**Files:** Modify `apps/owner-api/wrangler.toml`, `apps/owner-api/src/auth.ts`, `auth.test.ts`.

- [ ] **Step 1:** Mirar si el proyecto firma con claves asimétricas: `GET <SUPABASE_URL>/auth/v1/.well-known/jwks.json` (pública). Si devuelve claves ES256/RS256 → seguir con Step 2; si está vacío → saltar a Step 5 y anotar en la bitácora que la comprobación local no es posible.
- [ ] **Step 2:** Pruebas en `auth.test.ts`: `token válido firmado con la clave del JWKS no llama a /auth/v1/user`; `token caducado → 401`; `firma de otra clave → 401`; `kid desconocido recarga el JWKS una vez`.
- [ ] **Step 3:** FAIL.
- [ ] **Step 4:** `verifyLocally(token, jwks): Promise<{id,email}|null>` con `crypto.subtle`, JWKS guardado en memoria 10 min; `fetchUser` solo si no se puede comprobar en local. PASS.
- [ ] **Step 5:** `[placement] mode = "smart"` en `wrangler.toml`. Commit `owner-api: sesión sin viaje extra y Smart Placement`.

### Tarea 2.2: Service worker guarda páginas del panel

**Files:** Modify `apps/owner-panel/public/sw.js`, `apps/owner-panel/src/lib/sw.test.ts`.

- [ ] **Step 1:** Pruebas en `sw.test.ts`: `/_astro/* se sirve de la caché si está`; `una página del panel se sirve de la caché y se renueva por detrás`; `nunca guarda peticiones a otro origen (owner-api, supabase)`; `al activar una versión nueva borra cachés de otra versión`; los avisos push siguen como estaban.
- [ ] **Step 2:** FAIL.
- [ ] **Step 3:** Caché `panel-pages-v<N>`: cache-first para `/_astro/`, stale-while-revalidate para navegaciones del mismo origen, nada más. Actualizar el comentario de cabecera.
- [ ] **Step 4:** PASS.
- [ ] **Step 5:** Commit `panel: páginas guardadas en el móvil`.

### Tarea 2.3: Cierre del paso 2

- [ ] Verificación global; permiso de Arin; desplegar owner-api y panel; medir y anotar. Meta: visita repetida < 100 ms con lo guardado, datos frescos < 500 ms.

## Paso 3 — Ingredientes: base de datos, core y owner-api

### Tarea 3.1: Migración

**Files:** Create `supabase/migrations/20261221120000_kitchen_ingredients_plus.sql`, `supabase/tests/kitchen_yield.sql`.

**Interfaces (Produces):**

- `kitchen_ingredients.yield_pct smallint not null default 100 check (yield_pct between 1 and 100)`, `kitchen_ingredients.buy_at text null check (length(btrim(buy_at)) between 1 and 40)`, `price_minor` sin `not null`.
- `kitchen_purchases.kind text not null default 'compra' check (kind in ('compra','conteo'))`, `total_minor` admite null.
- `record_kitchen_purchases(p_tenant uuid, p_items jsonb, p_day date) returns jsonb` — items `[{ingredient_id, quantity, total_minor|null}]`; todo o nada; `{status:'saved', ids:[…]}` o `{status:'not_found'}`; precio = `round(total/quantity)` solo si `total_minor` no es null.
- `count_kitchen_stock(p_tenant uuid, p_counts jsonb, p_day date) returns jsonb` — counts `[{ingredient_id, quantity}]`; pone `remaining = 0` en sus lotes y crea un lote `kind='conteo'`, `total_minor null`, `remaining = quantity`; no toca el precio.
- `sell_kitchen_dish` (reemplazada): coste `quantity × p_qty × coalesce(price_minor,0) × 100 / yield_pct`; lo gastado `quantity × p_qty × 100 / yield_pct`.
- El «agotado» de `20261218120000_kitchen_web.sql` y los avisos de `kitchen_period_summary`/Hoy que comparan existencias con la receta: usar la cantidad bruta (`quantity × 100 / yield_pct`). «Compré» del resumen: solo `kind = 'compra'`.
- Revisar con `grep -n "price_minor\|di.quantity" supabase/migrations/2026121*.sql` cada función que lo lea y que tolere null.

- [ ] **Step 1:** Prueba `kitchen_yield.sql` (mismo formato que `kitchen_inventory.sql`): KY1 aprovecho por defecto 100; KY2 vender cebolla 0,2 kg con precio 500/kg y 70 % → coste guardado 143 y lotes bajan 0,286 (±0,001); KY3 ingrediente sin precio → venta con coste 0, sin error; KY4 `record_kitchen_purchases` con dos líneas, una con total y otra sin → precio cambia solo en la primera; KY5 una línea de otro negocio → nada guardado (`not_found`); KY6 `count_kitchen_stock` a 3 kg → existencias 3, precio igual, «Compré» del mes igual; KY7 plato de la web «agotado» cuando hay 0,25 kg y la receta pide 0,2 kg al 70 %; KY8 solo service_role puede ejecutar las funciones nuevas.
- [ ] **Step 2:** Sin base local: correr en una Postgres 16 temporal con `node ops/run-sql-tests.mjs --bootstrap` (como en «Platos de ejemplo, paso 1») → FAIL.
- [ ] **Step 3:** Escribir la migración. Re-correr → PASS; `pnpm check:migrations`.
- [ ] **Step 4:** Commit `cocina: aprovecho, conteo y compras por lote (sin aplicar)`.

### Tarea 3.2: core — aprovecho y «falta precio»

**Files:** Create `packages/core/src/kitchen-yield.ts` (+ `.test.ts`); Modify `packages/core/src/kitchen-verdict.ts` (+ test).

**Interfaces (Produces):**

- `realPriceMinor(priceMinor: number | null, yieldPct: number): number | null` → `Math.round(price * 100 / yield)`.
- `lineCostMinor(netQuantity: number, priceMinor: number | null, yieldPct: number): number` (sin redondear; el total se redondea fuera).
- `grossQuantity(netQuantity: number, yieldPct: number): number` (3 decimales).
- `dishVerdict(sale, ingredients, share, missingPrice: string | null = null)`; `Verdict.missingPrice: string | null`. Con `missingPrice` → `light: "amarillo"`, `suggestedMinor: null`.

- [ ] **Step 1:** Pruebas: `realPriceMinor(500,70) === 714`; `realPriceMinor(null,70) === null`; `lineCostMinor(0.2,500,70) ≈ 142.86`; `grossQuantity(0.2,70) === 0.286`; `dishVerdict(1000,100,0,"Huevos")` → amarillo, `missingPrice: "Huevos"`, `suggestedMinor: null`; sin `missingPrice` el resultado es el de hoy.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** PASS. **Step 5:** Commit `core: aprovecho y falta precio`.

### Tarea 3.3: owner-api — ingredientes, conteo, compras por lote, veredictos

**Files:** Modify `apps/owner-api/src/kitchen.ts`, `kitchen-schema.ts`, `index.ts` y sus pruebas (`kitchen.test.ts`, `kitchen-schema.test.ts`, `kitchen-routes.test.ts`).

**Interfaces (Produces):**

- `Ingredient = { id, name, unit, priceMinor: number | null, yieldPct: number, buyAt: string | null, updatedAt }`; `IngredientInput` igual sin id/updatedAt (`yieldPct` entero 1–100, defecto 100; `buyAt` recortado, 1–40 o null; `priceMinor` null permitido).
- `POST /kitchen/stock/count` body `{ counts: { ingredientId: string; quantity: number }[] }` (1–200 líneas, cantidad ≥ 0) → `{ status: "saved" }`.
- `POST /kitchen/purchases/batch` body `{ items: { ingredientId: string; quantity: number; totalMinor: number | null }[] }` (1–100) → `{ ids: string[] }`; 404 `ingredient_not_found` si alguno no es del negocio.
- `ingredientsCost` usa `lineCostMinor`; `listVerdicts` pasa `missingPrice` = nombre (orden alfabético) del primer ingrediente del plato sin precio.
- Ambas rutas nuevas: 403 en solo lectura, como las demás de escritura.

- [ ] **Step 1:** Pruebas de esquema (aprovecho 0 y 101 rechazados; `buyAt` de 41 rechazado; precio null aceptado), de rutas (cuerpo enviado a cada RPC; solo lectura → 403) y de veredicto con precio null.
- [ ] **Step 2:** FAIL. **Step 3:** Implementar. **Step 4:** PASS + `pnpm test`.
- [ ] **Step 5:** Commit `owner-api: aprovecho, conteo y compras por lote`.

### Tarea 3.4: Cierre del paso 3

- [ ] Verificación global. Pedir permiso a Arin → aplicar la migración, correr `--test kitchen_yield` y las anteriores (`kitchen_inventory`, `kitchen_web`, `kitchen_summary`, `kitchen_sample`) en verde → desplegar owner-api. El panel actual debe seguir funcionando (los campos nuevos son opcionales para él).

## Paso 4 — Pantalla Ingredientes (tabla y «Contar lo que hay»)

### Tarea 4.1: Vista pura de la tabla

**Files:** Create `apps/owner-panel/src/lib/ingredientes-view.ts` (+ test), `ingredientes-data.ts`.

**Interfaces (Produces):**

- `IngredientRow = { id, name, unit, priceMinor: number|null, yieldPct, realPriceMinor: number|null, onHand: number|null, minQuantity: number|null, buyAt: string|null, dishCount: number, missingPrice: boolean }`.
- `ingredientRows(ingredients: Ingredient[], stock: StockItem[], dishes: Dish[]): IngredientRow[]` (orden alfabético; `onHand` null si no se lleva).
- `buyAtSuggestions(rows): string[]` (únicos, orden alfabético).
- `ingredientes-data.ts`: `fetchIngredients`, `createIngredient`, `updateIngredient`, `deleteIngredient` (tipos del Paso 3), `fetchStock`, `setIngredientMin`, `countStock(counts)`, `savePurchases(items)`.

- [ ] Steps TDD: pruebas con cebolla (500, 70 %, 2 platos) → `realPriceMinor 714`, `dishCount 2`; huevo sin precio → `missingPrice true`; ingrediente sin compras → `onHand null`. FAIL → implementar → PASS → commit `panel: vista de ingredientes`.

### Tarea 4.2: Casilla que se guarda sola

**Files:** Create `apps/owner-panel/src/lib/cell-save.ts` (+ test).

**Interfaces (Produces):** `attachCellSave(input: HTMLInputElement | HTMLSelectElement, save: (value: string) => Promise<string | null>): void` — guarda al salir (`change`/`blur`) solo si cambió; `save` devuelve un texto de error o null; muestra ✓ 2 s o el error junto a la casilla y conserva lo escrito; Escape devuelve el valor anterior.

- [ ] Steps TDD (jsdom/happy-dom como en otras pruebas del panel): sin cambio no llama; error deja el texto y muestra el mensaje; éxito pone `data-saved`. Commit `panel: casilla que se guarda sola`.

### Tarea 4.3: Pantalla `/ingredientes`

**Files:** Create `apps/owner-panel/src/pages/ingredientes.astro`, `src/lib/ingredientes-app.ts`; Modify `nav-items.ts` («Compras» → «Ingredientes», `/ingredientes`, key `ingredientes`) y su prueba.

- [ ] **Step 1:** Prueba de `nav-items` actualizada (lista del restaurante con «Ingredientes») → FAIL → cambiar → PASS.
- [ ] **Step 2:** Pantalla según el spec (sección I «La tabla»): columnas en ese orden, primera fija y desplazamiento lateral en su caja, fila «+ Escribe un ingrediente nuevo» (crea con kg), borrar con «¿Borrar <nombre>?» y mensaje del servidor si un plato lo usa; «Dónde lo compro» con `<datalist>` de `buyAtSuggestions`. Usa `loadScreen` (1.2) y actualiza solo la fila (V7).
- [ ] **Step 3:** «Contar lo que hay»: la columna Tengo pasa a casillas; «Guardar el conteo» envía solo las cambiadas a `countStock`; «Cancelar» vuelve sin guardar.
- [ ] **Step 4:** `pnpm test`, `pnpm typecheck`; abrir en `pnpm --filter @local-saas-engine/owner-panel dev` a 375 px y 1280 px (captura con Playwright si hay sesión; si no, anotar que falta).
- [ ] **Step 5:** Commit `panel: pantalla Ingredientes`. Cierre: verificación global, permiso, desplegar panel. `/compras` sigue existiendo hasta el Paso 5.

## Paso 5 — Lista de la compra, PDF, WhatsApp y «Ya compré»

### Tarea 5.1: Vista pura de la lista y lectura de lo escrito

**Files:** Create `apps/owner-panel/src/lib/written-quantity.ts` (+ test), `src/lib/lista-compra.ts` (+ test).

**Interfaces (Produces):**

- `parseWritten(text: string): { name: string; quantity: number | null; unit: "kg"|"g"|"l"|"ml"|"ud"|null } | null` — la cantidad y unidad van al final.
- `suggestedQuantity(onHand: number, min: number, unit: IngredientUnit): number` = `2*min − onHand`, redondeado hacia arriba a 0,1 (kg/l) o 1 (ud), mínimo un paso.
- `shoppingGroups(rows: IngredientRow[], stock: StockItem[]): { place: string; items: { ingredientId; name; unit; quantity: number }[] }[]` — sitios en orden alfabético, «Otros» al final.
- `whatsappText(groups, storeName: string, dayText: string): string` y `whatsappHref(text): string` (`https://wa.me/?text=`).
- `ShoppingDraft = { ticks: Record<string, { quantity: number; paidMinor: number | null }>; extras: { name: string; quantity: number; unit: …; paidMinor: number | null }[] }`; `loadDraft(userId, storage)`, `saveDraft(userId, draft, storage)`, clave `shopping-draft:v1:<userId>`.

- [ ] **Step 1:** Pruebas: `parseWritten("cebolla 200 g")` → `{name:"cebolla",quantity:200,unit:"g"}`; `"200g"` sin nombre → `name:""`; `"Tomate cherry 250 g"` → nombre «Tomate cherry»; `"arroz 0,5 kg"` y `"arroz 1.5 kg"`; `"huevos 2"` → `quantity 2, unit null`; `"leche"` → `quantity null`. `suggestedQuantity(0.5,2,"kg") === 3.5`; `(3,2,"ud") === 1`. Grupos: «Makro» antes de «Mercado», «Otros» último. Borrador: guardar y leer da lo mismo; otro userId → vacío.
- [ ] **Step 2–4:** FAIL → implementar → PASS. **Step 5:** Commit `panel: lista de la compra (cálculo)`.

### Tarea 5.2: Lista en la pantalla Ingredientes

**Files:** Modify `ingredientes.astro`, `ingredientes-app.ts`; Create `public/_redirects` (`/compras /ingredientes 301`); Delete `src/pages/compras.astro`, `compras-app.ts`, `compras-view.ts`(+test), `compras-data.ts` (lo que siga usándose se mueve a `ingredientes-data.ts`).

- [ ] **Step 1:** Botón «Lista de la compra» en la misma pantalla (sección que se abre y cierra, sin cambiar de página): grupos por sitio, ✔ y «Pagué» por fila, cantidad editable, «+ Algo más que compré» (usa `parseWritten`; si no existe el ingrediente, se crea al pulsar «Ya compré»). Cada cambio → `saveDraft` al momento.
- [ ] **Step 2:** «Ya compré» → crea los que falten, `savePurchases` con lo marcado (cantidad pasada a kg/l con `toBaseQuantity`); éxito → borra del borrador lo comprado y recarga existencias; error → mensaje y el borrador intacto.
- [ ] **Step 3:** «Descargar PDF»: `@media print` que muestra solo la lista (título: nombre del negocio y fecha) + `window.print()`. «Mandar por WhatsApp»: enlace `whatsappHref`.
- [ ] **Step 4:** `pnpm test`, typecheck, knip (sin restos de compras); probar en dev a 375 px: imprimir a PDF desde el navegador.
- [ ] **Step 5:** Commit `panel: lista de la compra con PDF, WhatsApp y Ya compré`. Cierre: verificación global, permiso, desplegar panel; comprobar `curl -sI …/compras` → 301 a `/ingredientes`.

## Paso 6 — Platos en tabla e ingredientes escritos dentro del plato

### Tarea 6.1: Vista pura de la tabla de platos

**Files:** Modify `apps/owner-panel/src/lib/platos-view.ts` (+ test), `platos-calc.ts` (+ test).

**Interfaces (Produces):**

- `dishCost` usa `lineCostMinor` (core) y recibe ingredientes con `yieldPct` y `priceMinor|null`.
- `DishRow = { id, name, light, costMinor: number|null, saleMinor, profitMinor: number|null, percent: number|null, note: string|null }` (null si falta precio; `note` = «Falta el precio de X» o la pista del veredicto).
- `dishRows(dishes, verdicts, ingredients): DishRow[]` — orden rojo, amarillo, verde; dentro, menor `percent` primero (null delante).
- `lowMarginText(rows): string | null` → «1 plato deja poca ganancia» / «3 platos dejan poca ganancia» / null si ninguno (cuenta rojo y amarillo).
- `verdictLine` muestra `missingPrice`.

- [ ] Steps TDD con los platos de ejemplo (Hamburguesa 330 → rojo/amarillo arriba, Tortilla abajo); plural y singular; fila con precio que falta. Commit `panel: tabla de platos (cálculo)`.

### Tarea 6.2: Buscador de ingrediente en la línea del plato

**Files:** Create `apps/owner-panel/src/lib/ingredient-picker.ts` (+ test).

**Interfaces (Produces):** `matchIngredients(query: string, ingredients: Ingredient[]): Ingredient[]` (sin acentos ni mayúsculas, empieza-por primero, máx. 6); `unitForWritten(unit: "g"|"kg"|"ml"|"l"|"ud"|null): IngredientUnit` (g/kg→kg, ml/l→l, resto→ud); `PendingIngredient = { name: string; unit: IngredientUnit; priceMinor: number | null }`.

- [ ] Steps TDD: «ceb» encuentra «Cebolla» y «cebolla morada», «Cebolla» primero; «cebolla» con «Cebolla» existente no propone crear; `unitForWritten("ml") === "l"`. Commit `panel: buscador de ingredientes`.

### Tarea 6.3: Pantalla Platos

**Files:** Modify `apps/owner-panel/src/pages/platos.astro`, `src/lib/platos-app.ts`, `platos-data.ts`.

- [ ] **Step 1:** Quitar la sección «Mis ingredientes» y su ventana (ya están en Ingredientes). Tabla con `dishRows` (móvil: Plato · Gano · %; desde 768 px todas), aviso `lowMarginText` arriba, ordenar al tocar la cabecera.
- [ ] **Step 2:** Ventana del plato: cada línea = caja con `matchIngredients` + cantidad (acepta «200 g», usa `parseWritten`); unidad mostrada sola; si no existe, «Crear "<nombre>"» abre en la línea «Se compra por» (de `unitForWritten`) y «Precio (opcional)». Al guardar: crear pendientes → guardar plato. Si el plato falla tras crear ingredientes, los ingredientes se quedan (aviso en el error; no se borran).
- [ ] **Step 3:** Borrar con «¿Borrar <nombre>?». Actualizar solo la fila tras guardar o borrar (V7; los veredictos se piden de nuevo en segundo plano).
- [ ] **Step 4:** `pnpm test`, typecheck; dev a 375 px.
- [ ] **Step 5:** Commit `panel: Platos en tabla e ingredientes escritos`. Cierre: verificación global, permiso, desplegar panel.

## Paso 7 — Reservas con semana, calendario y comida/cena

### Tarea 7.1: owner-api — días con reservas y cliente que repite

**Files:** Modify `apps/owner-api/src/kitchen.ts`, `index.ts`, `kitchen-routes.test.ts`.

**Interfaces (Produces):**

- `GET /kitchen/reservations/days?from=YYYY-MM-DD&to=YYYY-MM-DD` → `{ today: string; days: { day: string; reservations: number; people: number }[] }`; máx. 62 días; sin canceladas; solo días con reservas; `today` en la zona del negocio; fechas mal → 400.
- `GET /kitchen/reservations/guest?phone=<texto>` → `{ name: string | null }` — nombre de la reserva más reciente con ese teléfono (comparando solo dígitos), del propio negocio.

- [ ] Steps TDD (consulta enviada a Supabase con `tenant_id`, sumas, 400 con rango de 63 días, teléfono «+34 600 11 22 33» encuentra «34600112233»). Lectura directa de tablas por REST como `listReservations`; sin migración salvo que falte un índice (anotar). Commit `owner-api: días con reservas y cliente que repite`.

### Tarea 7.2: Vista pura de Reservas

**Files:** Modify `apps/owner-panel/src/lib/reservas-view.ts` (+ test).

**Interfaces (Produces):** `weekOf(day: string): string[]` (lunes a domingo); `monthGrid(month: "YYYY-MM"): (string | null)[][]` (semanas que empiezan en lunes); `splitTurns(rs: Reservation[]): { comida: Reservation[]; cena: Reservation[]; comidaPeople: number; cenaPeople: number }` (corte `"17:00"`, canceladas al final de su turno y sin sumar); `dayChoice(today: string): { hoy: string; manana: string }`.

- [ ] Steps TDD: `weekOf("2026-12-31")` → `2026-12-28` … `2027-01-03`; `monthGrid("2027-02")` empieza en lunes 1; `16:59` comida y `17:00` cena; cancelada no suma. Commit `panel: semana, mes y turnos (cálculo)`.

### Tarea 7.3: Pantalla Reservas

**Files:** Modify `apps/owner-panel/src/pages/reservas.astro`, `src/lib/reservas-app.ts`, `reservas-data.ts`.

- [ ] **Step 1:** Cabecera «Hoy» + nombre del mes (tocarlo abre el calendario) + ‹ › que cambian de semana + franja de la semana con personas (de `/days`); tocar el mes abre la cuadrícula del mes en una ventana con personas por día; tocar un día lo abre y cierra la ventana.
- [ ] **Step 2:** Lista del día en «Comida · N personas» y «Cena · N personas»; título «Sábado 18 · 5 reservas · 26 personas».
- [ ] **Step 3:** Formulario: Día con «Hoy», «Mañana», «Elegir día» (`<input type="date">`), empieza en el día que se ve; teléfono al salir de la casilla → `/guest` y rellena el nombre si está vacío. Guardar actualiza la lista y la franja sin recargar todo (V7).
- [ ] **Step 4:** `pnpm test`, typecheck; dev a 375 px.
- [ ] **Step 5:** Commit `panel: Reservas con semana y calendario`. Cierre: verificación global, permiso, desplegar owner-api y panel.

## Paso 8 — Cierre y confirmación de Arin

- [ ] Medición final de velocidad (mismo método que la auditoría) y tabla antes/después en la bitácora.
- [ ] Revisión con `vectorlab-ux-skills:ux-audit` de Ingredientes, Platos y Reservas (375 px y 1280 px).
- [ ] Pedir a Arin que pruebe en su móvil: abrir pantallas, crear un plato con «cebolla 200 g», marcar la lista y «Ya compré», reservar a 30 días. Anotar lo que diga.
- [ ] Revisión final de la rama con `superpowers:requesting-code-review`.
