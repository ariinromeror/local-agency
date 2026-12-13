import { signedMoney } from "./platos-calc";
import type { Summary } from "./hoy-data";

/** Textos de «Hoy». Todo puro. */

export type Big = { label: string; value: string; tone?: "good" | "bad" };

/** «Gané» en verde si es cero o más; en rojo si pierde dinero. */
export function earnedBig(summary: Summary, currency: string): Big {
  return {
    label: "Gané",
    value: signedMoney(summary.earnedMinor, currency),
    tone: summary.earnedMinor >= 0 ? "good" : "bad",
  };
}

/** Las tres cifras grandes de «Hoy». */
export function bigNumbers(summary: Summary, currency: string): Big[] {
  return [
    { label: "Vendí", value: signedMoney(summary.soldMinor, currency) },
    earnedBig(summary, currency),
    { label: "Reservas", value: String(summary.reservations) },
  ];
}

/** Un restaurante entra por «Hoy»; las demás tiendas siguen con su Inicio de siempre. */
export function homeTarget(vertical: string | null): "/hoy" | null {
  return vertical === "restaurante" ? "/hoy" : null;
}
