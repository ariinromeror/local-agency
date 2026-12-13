import type { Verdict } from "@local-saas-engine/core/kitchen-verdict";
import type { Ingredient } from "./platos-data";
import { signedMoney } from "./platos-calc";

/** Textos de las listas de «Platos». */

export function ingredientText(i: Ingredient, currency: string): string {
  return `${i.name} · ${signedMoney(i.priceMinor, currency)} por ${i.unit}`;
}

/** La frase del semáforo de un plato: icono, cuánto deja y (si hace falta) qué hacer. */
export function verdictLine(
  v: Verdict,
  currency: string,
): { icon: "🟢" | "🟡" | "🔴"; text: string; hint: string | null } {
  const money = (minor: number): string => signedMoney(minor, currency);
  if (v.light === "rojo") {
    return {
      icon: "🔴",
      text: `Pierdes ${money(-v.leavesMinor)} por plato`,
      hint:
        v.suggestedMinor === null
          ? null
          : `Súbelo a ${money(v.suggestedMinor)}`,
    };
  }
  const text = `Te deja ${money(v.leavesMinor)} por plato`;
  if (v.light === "verde") return { icon: "🟢", text, hint: null };
  return {
    icon: "🟡",
    text,
    hint:
      v.suggestedMinor === null
        ? "Ponle precio"
        : `Ajustado: súbelo a ${money(v.suggestedMinor)}`,
  };
}
