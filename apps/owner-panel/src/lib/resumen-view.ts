import { earnedBig, type Big } from "./hoy-view";
import { signedMoney } from "./platos-calc";
import type { Summary } from "./hoy-data";

/** Textos de «Resumen del mes». Todo puro. */

/** Vendí, Gasté (gastos + ingredientes de lo vendido) y Gané: así Vendí − Gasté = Gané. */
export function monthNumbers(summary: Summary, currency: string): Big[] {
  return [
    { label: "Vendí", value: signedMoney(summary.soldMinor, currency) },
    {
      label: "Gasté",
      value: signedMoney(
        summary.expensesMinor + summary.ingredientsCostMinor,
        currency,
      ),
    },
    earnedBig(summary, currency),
  ];
}

/** «Compré» es un dato aparte: no se resta de «Gané». */
export function boughtText(summary: Summary, currency: string): string {
  return `Compré: ${signedMoney(summary.boughtMinor, currency)}`;
}
