# Mi Cocina — Paso 2: API (owner-api) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rutas de owner-api para ingredientes, platos (con líneas) y gastos de Mi Cocina, más el total del mes por tipo.

**Architecture:** Igual que catálogo: validación en `kitchen-schema.ts`, acceso a datos en `kitchen.ts` con service_role, rutas en `index.ts`. El negocio sale siempre de la sesión. Dos funciones SQL nuevas (en la migración del paso 1, aún sin aplicar) para lo que debe ser atómico: guardar un plato con sus líneas y borrar un ingrediente diciendo en qué platos se usa.

**Tech Stack:** Cloudflare Worker (TS), PostgREST de Supabase, vitest, pruebas SQL con `ops/run-sql-tests.mjs`.

**Spec:** `docs/superpowers/specs/2026-12-13-mi-cocina-design.md`

## Global Constraints

- Escrituras solo con service_role y siempre `tenant_id = ctx.tenantId`; un `tenant_id` del cuerpo se ignora.
- Panel en solo lectura → 403 `tenant_read_only` en toda escritura.
- Dinero en céntimos enteros. Unidades `kg`, `l`, `ud`. Tipos de gasto `luz`, `agua`, `gas`, `nominas`, `otros`.
- Límites de la migración: nombre 1–80 (tras recortar), `price_minor`/`sale_price_minor` 0–100000000, `quantity` >0 y ≤100000 con 3 decimales, `amount_minor` 1–1000000000, nota ≤200.
- Sin claves nuevas, sin app nueva, sin tocar pantallas ni verticals.

## Review Focus

- Nombre repetido (mayúsculas o espacios distintos) → 409 `name_in_use`, no 503.
- Plato con un ingrediente de otro negocio o borrado → 400 `ingredient_not_found`, sin guardar nada.
- Plato con el mismo ingrediente dos veces → 400 `invalid_body` (la base lo rechazaría).
- Mes del resumen sin `?month` → mes actual en la zona del negocio (no la del servidor).
- Id en la URL que no es UUID → 404 sin consultar la base.

---

### Task 1: Funciones SQL

**Files:** Modify `supabase/migrations/20261213120000_mi_cocina.sql`, `supabase/tests/mi_cocina.sql`

**Interfaces — Produces:**

- `save_kitchen_dish(p_tenant uuid, p_id uuid, p_name text, p_sale_price_minor integer, p_items jsonb) returns jsonb` — `p_id` null = crear. `p_items` = `[{"ingredient_id": uuid, "quantity": number}]`. Devuelve `{status: 'saved', id, updated_at}` | `{status: 'not_found'}` | `{status: 'name_in_use'}` | `{status: 'ingredient_not_found'}`. Reemplaza todas las líneas.
- `delete_kitchen_ingredient(p_tenant uuid, p_id uuid) returns jsonb` → `{status: 'deleted'}` | `{status: 'not_found'}` | `{status: 'in_use', dishes: [nombres ordenados]}`.
- Ambas `security definer`, `search_path = ''`, solo service_role (revoke a public/anon/authenticated).

- [ ] Pruebas SQL MC7–MC11: crear, editar (reemplaza líneas), nombre repetido, ingrediente de otro negocio, borrar ingrediente en uso / libre / ajeno.
- [ ] Escribir las funciones; correr `node ops/run-sql-tests.mjs --bootstrap` en un Postgres vacío (Docker). Todo OK.

### Task 2: Validación (`kitchen-schema.ts`)

**Files:** Create `apps/owner-api/src/kitchen-schema.ts`, `apps/owner-api/src/kitchen-schema.test.ts`

**Interfaces — Produces:**

- `parseIngredientInput(raw: unknown): IngredientInput` → `{ name, unit, priceMinor }`
- `parseDishInput(raw: unknown): DishInput` → `{ name, salePriceMinor, items: {ingredientId, quantity}[] }` (máx. 40 líneas, sin repetir ingrediente)
- `parseExpenseInput(raw: unknown): ExpenseInput` → `{ kind, amountMinor, spentOn, note: string | null }`
- `parseMonth(value: string | null, timezone: string, now: number): string` → `YYYY-MM`; null = mes actual en la zona.
- `isUuid(v: string): boolean`
- Errores: no JSON/objeto → `invalid_body`; campo malo → 400 `invalid_kitchen` con `field`; mes malo → 400 `invalid_month`.

- [ ] Pruebas primero (nombre recortado, unidad fuera de lista, cantidad 0/negativa/4 decimales, ingrediente repetido, fecha inexistente, nota larga, mes por defecto en Guayaquil cerca de medianoche).
- [ ] Implementar; `pnpm vitest run apps/owner-api/src/kitchen-schema.test.ts` en verde.

### Task 3: Datos (`kitchen.ts`)

**Files:** Create `apps/owner-api/src/kitchen.ts`, `apps/owner-api/src/kitchen.test.ts`; Modify `apps/owner-api/src/http.ts` (mensaje opcional)

**Interfaces — Produces:**

- `listIngredients / createIngredient / updateIngredient / deleteIngredient`
- `listDishes / createDish / updateDish / deleteDish`
- `listExpenses(month) / createExpense / updateExpense / deleteExpense / expenseSummary(month)` → `{ month, totals: {luz,agua,gas,nominas,otros}, totalMinor }`
- `ApiError` gana un 4.º parámetro opcional `message` (texto en español) que `errorResponse` añade al cuerpo.
- Errores: 404 `ingredient_not_found` / `dish_not_found` / `expense_not_found`; 409 `name_in_use`; 409 `ingredient_in_use` con `message`: «No se puede borrar «Harina»: se usa en Pizza, Pan. Quítalo de esos platos primero.»
- PostgREST 409 con código `23505` → `name_in_use`.

- [ ] Pruebas primero con `fakeFetch`: URL siempre lleva `tenant_id=eq.<T>`, solo lectura → 403, conversión de filas, errores.
- [ ] Implementar; pruebas en verde.

### Task 4: Rutas

**Files:** Modify `apps/owner-api/src/index.ts`; Create `apps/owner-api/src/kitchen-routes.test.ts`

Rutas: `GET|POST /kitchen/ingredients`, `PUT|DELETE /kitchen/ingredients/:id`, igual para `/kitchen/dishes` y `/kitchen/expenses`, `GET /kitchen/expenses?month=YYYY-MM`, `GET /kitchen/expenses/summary?month=YYYY-MM`.

- [ ] Pruebas de rutas (tenant del cuerpo ignorado, id no UUID → 404, borrar ingrediente en uso → 409 con mensaje).
- [ ] Implementar; `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm knip`, `pnpm format:check` en verde.
- [ ] Anotar en `BITACORA.md` y dejar «CONTINUAR AQUÍ» con el prompt del paso 3.
