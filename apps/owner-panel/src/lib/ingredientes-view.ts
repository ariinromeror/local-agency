import { realPriceMinor } from "@local-saas-engine/core/kitchen-yield";
import type { DishUse, Ingredient, StockItem } from "./ingredientes-data";

/** Una fila de la tabla «Ingredientes». Todo puro. */
export type IngredientRow = {
  id: string;
  name: string;
  unit: Ingredient["unit"];
  priceMinor: number | null;
  yieldPct: number;
  realPriceMinor: number | null;
  /** null = no se lleva (nunca se ha comprado ni contado). */
  onHand: number | null;
  minQuantity: number | null;
  buyAt: string | null;
  dishCount: number;
  missingPrice: boolean;
};

export function ingredientRows(
  ingredients: Ingredient[],
  stock: StockItem[],
  dishes: DishUse[],
): IngredientRow[] {
  const stockById = new Map(stock.map((s) => [s.ingredientId, s]));
  const uses = new Map<string, number>();
  for (const dish of dishes) {
    for (const id of new Set(dish.items.map((i) => i.ingredientId))) {
      uses.set(id, (uses.get(id) ?? 0) + 1);
    }
  }
  return ingredients
    .map((i): IngredientRow => {
      const s = stockById.get(i.id);
      return {
        id: i.id,
        name: i.name,
        unit: i.unit,
        priceMinor: i.priceMinor,
        yieldPct: i.yieldPct,
        realPriceMinor: realPriceMinor(i.priceMinor, i.yieldPct),
        onHand: s?.tracked ? s.onHand : null,
        minQuantity: s?.minQuantity ?? null,
        buyAt: i.buyAt,
        dishCount: uses.get(i.id) ?? 0,
        missingPrice: i.priceMinor === null,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
}

/** Sitios ya usados en «Dónde lo compro»: únicos y en orden alfabético. */
export function buyAtSuggestions(rows: IngredientRow[]): string[] {
  const set = new Set<string>();
  for (const r of rows) if (r.buyAt) set.add(r.buyAt);
  return [...set].sort((a, b) => a.localeCompare(b, "es"));
}

/** 2.5 → «2,5»; 3 → «3»; hasta 3 decimales, sin ceros de más. */
export function formatQuantity(value: number): string {
  return String(Math.round(value * 1000) / 1000).replace(".", ",");
}
