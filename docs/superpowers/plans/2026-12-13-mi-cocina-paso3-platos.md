# Mi Cocina · Paso 3 — Pantalla «Platos» Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** Pantalla `/platos` en owner-panel: ingredientes y platos con crear/editar/borrar y coste/precio/ganancia al instante.

**Architecture:** Lógica pura y probada en `platos-calc.ts`; llamadas en `platos-data.ts`; DOM en `platos-app.ts`; HTML en `pages/platos.astro` (mismo marco, bandas y estilos que Ventas/Catálogo). Ruta propia, sin entrada en el menú (paso 5).

**Tech Stack:** Astro, TypeScript, Tailwind del panel, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-mi-cocina-design.md`

## Global Constraints

- Sin tocar `apps/owner-api` ni verticals; sin claves ni app nuevas.
- Dinero en céntimos (enteros); unidades de ingrediente `kg`, `l`, `ud`; cantidades con 3 decimales máx.
- Textos en español, cortos. `ingredient_in_use` muestra el `message` del servidor.

## Review Focus

- Coma decimal («12,50») al escribir precios y cantidades → se acepta.
- Gramos/ml → se guardan en kg/l (250 g = 0.25 kg).
- Plato sin líneas → coste 0, ganancia = precio.
- Línea con ingrediente ya borrado → no rompe el cálculo.
- Ganancia negativa → se muestra con signo menos.

### Task 1: Errores y llamadas

**Files:** Modify `apps/owner-panel/src/lib/api.ts`, `api.test.ts`; Create `platos-data.ts`.

- [ ] Test: `apiErrorText` de `name_in_use`, `ingredient_not_found`, `dish_not_found`, `invalid_kitchen`; `ownerFetch` pone `message` del cuerpo en `OwnerApiError.message2`… (campo `serverMessage?: string`).
- [ ] `OwnerApiError(code, status, serverMessage?)`; `ownerFetch` lo rellena si el cuerpo trae `message` texto.
- [ ] `platos-data.ts`: `fetchIngredients/createIngredient/updateIngredient/deleteIngredient`, `fetchDishes/createDish/updateDish/deleteDish` (tipos `Ingredient`, `Dish`, `DishBody`).

### Task 2: Cálculo

**Files:** Create `platos-calc.ts`, `platos-calc.test.ts`.

- [ ] Tests: `parseDecimal("12,50")=12.5`, `""→null`; `parseMinor("12,50")=1250`; `toBaseQuantity(250,"g","kg")=0.25`, `(500,"ml","l")=0.5`; `dishCost(items, ingredients)`; `profit` negativo; ingrediente ausente se ignora; `quantityUnits("kg")=["kg","g"]`.
- [ ] Implementar esas funciones (puras).

### Task 3: Pantalla

**Files:** Create `pages/platos.astro`, `platos-app.ts`; Modify `nav-items.ts` (solo `NavKey` += `"platos"`), `markup-contract.test.ts` (`PAGE_FILES` += `"platos"`).

- [ ] Contrato de marcado en rojo → crear página y lógica hasta verde.
- [ ] Dos listas, dos diálogos (ingrediente, plato) con confirmación de borrar; resumen vivo coste/venta/ganancia; solo lectura desactiva botones.

### Task 4: Verificación y bitácora

- [ ] `pnpm test`, typecheck, lint, knip, formato. Anotar en `BITACORA.md` y «CONTINUAR AQUÍ» (paso 4).
