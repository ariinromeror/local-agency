# Platos de ejemplo al crear un restaurante — Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (una tarea por ventana) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** un restaurante nuevo nace con 6 platos de muestra (con ingredientes) que el dueño edita o borra.

**Architecture:** función SQL `kitchen_seed_sample(p_tenant uuid)` (solo `service_role`, idempotente, todo o nada) + `createTenant` en agency-api la llama por RPC cuando `template_id === "restaurante"`; si falla, se registra y el negocio se crea igual.

**Tech Stack:** Postgres/Supabase (migración + prueba SQL en `supabase/tests`, `node ops/run-sql-tests.mjs`), TypeScript/Vitest en `apps/agency-api`.

**Spec:** `docs/superpowers/specs/2026-12-13-platos-de-ejemplo-design.md`

## Global Constraints

- Español, para gente NO técnica. Precios en céntimos enteros (`price_minor`, `sale_price_minor`), sin conversión de moneda.
- Unidades solo `kg`, `l`, `ud`; nombres únicos por negocio sin distinguir mayúsculas (índices `kitchen_*_tenant_name_idx`).
- Sin tablas, claves ni apps nuevas. No se tocan restaurantes existentes.
- Secretos nunca en el chat ni en el repo. Un paso por ventana.
- Cambio al spec (mi decisión): si la función falla, `createTenant` registra con `console.error` y devuelve el negocio igual (no hay campo de aviso en `TenantListRow`).

## Review Focus

- Llamar la función dos veces (reintento): no duplica platos.
- Negocio que ya tiene un plato o ingrediente: queda intacto, no se añade nada.
- Dos negocios nuevos: los ingredientes de uno no aparecen en el otro.
- `template_id` distinto de `restaurante` o ausente: no se llama a la función.
- La función rechaza a quien no sea `service_role`.

---

### Task 1: Función SQL `kitchen_seed_sample` + prueba

**Files:**

- Create: `supabase/migrations/20261220120000_kitchen_sample.sql`
- Create: `supabase/tests/kitchen_sample.sql` (mismo estilo que `supabase/tests/owner_memberships_vertical.sql`: tabla temporal de resultados, `begin`/`rollback`)

**Interfaces:**

- Produces: `public.kitchen_seed_sample(p_tenant uuid) returns boolean` — `true` si cargó, `false` si el negocio ya tenía platos o ingredientes. `security definer`, `set search_path = public`, exige `auth.role() = 'service_role'` (copiar el patrón de `save_kitchen_dish` en `20261213120000_mi_cocina.sql`), `revoke` a public/anon/authenticated y `grant execute` a `service_role`.

- [ ] **Step 1: Escribir la prueba SQL** `kitchen_sample.sql` con estas comprobaciones (ids `KS1`–`KS5`), usando `set local role service_role`/claims como hacen las pruebas de `mi_cocina.sql`:
  - KS1: negocio nuevo → función devuelve `true`, 6 platos, cada plato con 3–5 líneas, todo con el `tenant_id` correcto.
  - KS2: segunda llamada → `false`, siguen 6 platos (sin duplicar).
  - KS3: negocio con 1 plato propio → `false`, sigue habiendo solo ese plato.
  - KS4: dos negocios cargados → ingredientes de cada uno solo con su `tenant_id`; sin líneas cruzadas.
  - KS5: llamada como `authenticated` → lanza excepción.
  - KS6: todo plato con precio de venta > coste (suma cantidad × precio) salvo uno marcado como «justo» (ver contenido abajo).
- [ ] **Step 2: Correr y ver que falla** — `node ops/run-sql-tests.mjs` → falla por función inexistente.
- [ ] **Step 3: Escribir la migración.** Comprueba idempotencia con `if exists (select 1 from kitchen_dishes where tenant_id = p_tenant) or exists (… kitchen_ingredients …) then return false`. Inserta ingredientes y platos y líneas en una sola ejecución (todo o nada por ser una función). Contenido fijo (precios en céntimos):
  - Ingredientes: huevo 20 ud, patata 120 kg, cebolla 100 kg, aceite 450 l, lechuga 150 ud, tomate 200 kg, pollo 400 kg, harina 90 kg, leche 110 l, carne molida 700 kg, pan hamburguesa 50 ud, pasta 180 kg, azúcar 120 kg.
  - Platos: Tortilla de patatas 450 (huevo 3 ud, patata 0.3 kg, cebolla 0.1 kg, aceite 0.05 l); Ensalada mixta 400 (lechuga 1 ud, tomate 0.15 kg, cebolla 0.05 kg, aceite 0.02 l); Croquetas de pollo 500 (pollo 0.15 kg, harina 0.05 kg, leche 0.2 l, aceite 0.05 l); Hamburguesa 700 (carne molida 0.18 kg, pan hamburguesa 1 ud, tomate 0.05 kg, lechuga 0.3 ud); Pasta al tomate 550 (pasta 0.12 kg, tomate 0.2 kg, cebolla 0.05 kg, aceite 0.03 l); Flan 300 (huevo 2 ud, leche 0.25 l, azúcar 0.06 kg). Un plato de «justo» a propósito: Hamburguesa a 700 con coste ≈ 600 (ganancia baja, para ver el semáforo); si el cálculo real da otra cosa, ajustar el precio de venta para que sea el único con ganancia baja y los demás claramente positivos.
- [ ] **Step 4: Correr `node ops/run-sql-tests.mjs`** → todas las filas `passed = true`. Además `pnpm check:migrations` en verde.
- [ ] **Step 5: Verificar con Arin antes de aplicar** (no aplicar en producción en esta ventana; solo la prueba local). Commit: `git add supabase/migrations/20261220120000_kitchen_sample.sql supabase/tests/kitchen_sample.sql && git commit -m "mi cocina: platos de ejemplo (función SQL)"`.

### Task 2: agency-api llama a la función al crear un restaurante

**Files:**

- Modify: `apps/agency-api/src/tenants.ts` (`createTenant`, línea ~383)
- Test: `apps/agency-api/src/tenants.test.ts`

**Interfaces:**

- Consumes: `kitchen_seed_sample(p_tenant uuid)` de la Tarea 1, vía `supabaseFetch(env, "/rest/v1/rpc/kitchen_seed_sample", { method: "POST", body: JSON.stringify({ p_tenant: row.id }) })` (mismo patrón que `tenant_entitlements`, línea ~129).
- Produces: nada nuevo; `createTenant` sigue devolviendo `TenantListRow`.

- [ ] **Step 1: Escribir las pruebas** (en `tenants.test.ts`, con el mismo mock de `fetch` que ya usan las pruebas de `createTenant`):
  - `createTenant llama a kitchen_seed_sample con el id cuando template_id es restaurante`.
  - `createTenant no llama a kitchen_seed_sample con otro template_id ni sin él`.
  - `createTenant devuelve el negocio aunque kitchen_seed_sample falle (500) y registra el error`.
- [ ] **Step 2: Correr** `pnpm --filter @local-saas-engine/agency-api test` (o el filtro equivalente del repo) → las 3 fallan.
- [ ] **Step 3: Implementar** en `createTenant`, después de obtener `row` y antes de `fetchEntitlements`: si `input.template_id === "restaurante"`, `await` la llamada RPC dentro de `try/catch`; en error o `!res.ok` hacer `console.error("kitchen_seed_sample failed", …)` sin lanzar.
- [ ] **Step 4: Verificar** pruebas del paquete, `pnpm typecheck`, `pnpm lint` en verde; `pnpm test` completo.
- [ ] **Step 5: Aplicar y desplegar** (con permiso de Arin ya dado por el flujo): aplicar la migración al Supabase real, comprobar que `kitchen_seed_sample` existe, desplegar `agency-api`, crear un restaurante de prueba y ver los 6 platos en «Platos»; borrar ese negocio de prueba. Commit: `git commit -m "agencia: restaurante nuevo con platos de ejemplo"`.

## Cobertura del spec

Función SQL idempotente y solo `service_role` (T1) · 6 platos con ingredientes compartidos y uno de ganancia baja (T1) · llamada al crear solo en `restaurante` y sin romper la creación (T2) · restaurantes existentes sin tocar (T1 KS3, no hay migración de datos) · pruebas SQL y de agency-api (T1, T2).
