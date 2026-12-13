import { shareOfFixedCosts } from "@local-saas-engine/core/kitchen-verdict";
import { KINDS, kindLabel } from "./gastos-calc";
import type { Expense, ExpenseSummary } from "./gastos-data";
import { signedMoney } from "./platos-calc";

/** Textos de «Gastos». */

export function expenseText(e: Expense, currency: string): string {
  const note = e.note ? ` · ${e.note}` : "";
  return `${e.spentOn} · ${kindLabel(e.kind)} · ${signedMoney(e.amountMinor, currency)}${note}`;
}

/** Una fila por tipo («Luz: USD 50.00») y al final el total del mes. */
export function summaryRows(
  s: ExpenseSummary,
  currency: string,
): { label: string; value: string }[] {
  return [
    ...KINDS.map((k) => ({
      label: kindLabel(k),
      value: signedMoney(s.totals[k], currency),
    })),
    { label: "Total del mes", value: signedMoney(s.totalMinor, currency) },
  ];
}

/** «Esto reparte USD 0.30 en cada plato»; sin platos al mes no se puede decir (null). */
export function shareText(
  fixedMinor: number,
  dishesPerMonth: number | null,
  currency: string,
): string | null {
  if (dishesPerMonth === null) return null;
  return `Esto reparte ${signedMoney(shareOfFixedCosts(fixedMinor, dishesPerMonth), currency)} en cada plato`;
}
