import type { Verdict } from "@local-saas-engine/core/kitchen-verdict";
import {
  dishVerdict,
  shareOfFixedCosts,
} from "@local-saas-engine/core/kitchen-verdict";
import type { Ingredient } from "./ingredientes-data";
import type { Dish, Verdicts } from "./platos-data";
import { dishCost, signedMoney } from "./platos-calc";

/** Textos de las listas de «Platos». */

export type DishRow = {
  id: string;
  name: string;
  light: Verdict["light"];
  /** null si falta algún precio. */
  costMinor: number | null;
  saleMinor: number;
  profitMinor: number | null;
  percent: number | null;
  note: string | null;
};

const LIGHT_ORDER = { rojo: 0, amarillo: 1, verde: 2 } as const;

function rowOf(dish: Dish, verdict: Verdict, currency: string): DishRow {
  const missing = verdict.missingPrice !== null;
  const sale = dish.salePriceMinor;
  const note = missing
    ? `Falta el precio de ${verdict.missingPrice}`
    : verdictLine(verdict, currency).hint;
  return {
    id: dish.id,
    name: dish.name,
    light: verdict.light,
    costMinor: missing ? null : sale - verdict.leavesMinor,
    saleMinor: sale,
    profitMinor: missing ? null : verdict.leavesMinor,
    percent:
      missing || sale <= 0
        ? null
        : Math.round((verdict.leavesMinor * 100) / sale),
    note,
  };
}

/**
 * Filas de la tabla de platos: rojo, amarillo, verde; dentro de cada color, la que
 * menos deja primero (las que no se pueden calcular, delante). Si el servidor aún no
 * tiene el veredicto de un plato, se calcula aquí con los mismos números.
 */
export function dishRows(
  dishes: Dish[],
  verdicts: Verdicts | null,
  ingredients: Ingredient[],
  currency = "",
): DishRow[] {
  const share = verdicts
    ? shareOfFixedCosts(verdicts.fixedCostsMinor, verdicts.dishesPerMonth)
    : 0;
  const byId = new Map(ingredients.map((i) => [i.id, i]));
  const rows = dishes.map((d) => {
    const server = verdicts?.dishes.find((x) => x.id === d.id)?.verdict;
    if (server) return rowOf(d, server, currency);
    const missing = d.items
      .map((l) => byId.get(l.ingredientId))
      .find((i) => i !== undefined && i.priceMinor === null);
    return rowOf(
      d,
      dishVerdict(
        d.salePriceMinor,
        dishCost(d.items, ingredients),
        share,
        missing?.name ?? null,
      ),
      currency,
    );
  });
  return rows.sort(
    (a, b) =>
      LIGHT_ORDER[a.light] - LIGHT_ORDER[b.light] ||
      (a.percent ?? -Infinity) - (b.percent ?? -Infinity) ||
      a.name.localeCompare(b.name, "es"),
  );
}

export type SortKey = "name" | "profit" | "percent";

/** Ordena al tocar una cabecera (1 = de menos a más, -1 = al revés). Las filas sin cálculo van delante. */
export function sortDishRows(
  rows: DishRow[],
  key: SortKey,
  dir: 1 | -1,
): DishRow[] {
  const value = (r: DishRow): number =>
    (key === "profit" ? r.profitMinor : r.percent) ?? -Infinity;
  return [...rows].sort((a, b) =>
    key === "name"
      ? dir * a.name.localeCompare(b.name, "es")
      : dir * (value(a) - value(b)) || a.name.localeCompare(b.name, "es"),
  );
}

/** «1 plato deja poca ganancia» / «3 platos dejan poca ganancia»; null si ninguno. */
export function lowMarginText(rows: DishRow[]): string | null {
  const n = rows.filter((r) => r.light !== "verde").length;
  if (n === 0) return null;
  return n === 1
    ? "1 plato deja poca ganancia"
    : `${n} platos dejan poca ganancia`;
}

/** La frase del semáforo de un plato: icono, cuánto deja y (si hace falta) qué hacer. */
export function verdictLine(
  v: Verdict,
  currency: string,
): { icon: "🟢" | "🟡" | "🔴"; text: string; hint: string | null } {
  const money = (minor: number): string => signedMoney(minor, currency);
  const missing =
    v.missingPrice === null ? null : `Falta el precio de ${v.missingPrice}`;
  if (v.light === "rojo") {
    return {
      icon: "🔴",
      text: `Pierdes ${money(-v.leavesMinor)} por plato`,
      hint:
        missing ??
        (v.suggestedMinor === null
          ? null
          : `Súbelo a ${money(v.suggestedMinor)}`),
    };
  }
  const text = `Te deja ${money(v.leavesMinor)} por plato`;
  if (v.light === "verde") return { icon: "🟢", text, hint: missing };
  return {
    icon: "🟡",
    text,
    hint:
      missing ??
      (v.suggestedMinor === null
        ? "Ponle precio"
        : `Ajustado: súbelo a ${money(v.suggestedMinor)}`),
  };
}
