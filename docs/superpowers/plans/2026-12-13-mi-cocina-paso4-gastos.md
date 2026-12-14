# Mi Cocina — Paso 4: pantalla «Gastos» (plan corto)

**Meta:** ruta `/gastos` en owner-panel: mes, resumen por tipo, lista y crear/editar/borrar gasto.
**Spec:** `docs/superpowers/specs/2026-12-13-mi-cocina-design.md`. Copia el estilo de «Platos».
**Límites:** sin tocar owner-api ni verticals; sin menú (paso 5).

## Archivos

- Crear `lib/gastos-calc.ts` (puro): `KINDS`, `kindLabel(kind)`, `currentMonth(now: Date)`, `monthOf(day)`, `defaultDay(month, now)`, `shiftMonth(m, ±1)`. + `gastos-calc.test.ts`.
- Crear `lib/gastos-data.ts`: `fetchExpenses(month)`, `fetchSummary(month)`, `createExpense`, `updateExpense`, `deleteExpense`.
- Crear `lib/gastos-view.ts`: `expenseText(e, currency)`, `summaryRows(s, currency)`. + `gastos-view.test.ts`.
- Crear `lib/gastos-app.ts` (`initGastos`) y `pages/gastos.astro`.
- Cambiar `lib/api.ts` (+`expense_not_found`, `invalid_month`), `api.test.ts`, `nav-items.ts` (NavKey), `markup-contract.test.ts` (PAGE_FILES).

## Pasos

1. Pruebas de calc y view (fallan) → implementar → pasan.
2. Textos de error en api.ts con su prueba.
3. Pantalla y página; contrato de marcado en verde.
4. `pnpm test`, typecheck, lint, knip, format:check.

## Casos que cuidar

- Mes sin gastos: lista vacía y totales en cero.
- Importe con coma o punto; importe 0 o texto → mensaje claro.
- Fecha fuera del mes elegido: se avisa y no se guarda.
- Diciembre → enero al cambiar de mes.
