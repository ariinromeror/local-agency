import { lineCostMinor } from "@local-saas-engine/core/kitchen-yield";

/** Cálculo de «Platos»: números escritos por el dueño, unidades y coste. Todo puro. */

export type IngredientUnit = "kg" | "l" | "ud";
export type QuantityUnit = IngredientUnit | "g" | "ml";

/** «12,50» o «12.5» → 12.5; vacío, texto o negativo → null. */
export function parseDecimal(text: string): number | null {
  const clean = text.trim().replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(clean)) return null;
  return Number(clean);
}

/** Precio escrito → céntimos enteros; null si no es un número válido. */
export function parseMinor(text: string): number | null {
  const n = parseDecimal(text);
  return n === null ? null : Math.round(n * 100);
}

/** Unidades que se pueden escribir para un ingrediente: la suya y, en kg/l, la pequeña. */
export function quantityUnits(unit: IngredientUnit): QuantityUnit[] {
  if (unit === "kg") return ["kg", "g"];
  if (unit === "l") return ["l", "ml"];
  return ["ud"];
}

/** Pasa gramos/ml a kg/l (3 decimales, como la API); lo demás queda igual. */
export function toBaseQuantity(value: number, written: QuantityUnit): number {
  const scaled = written === "g" || written === "ml" ? value / 1000 : value;
  return Math.round(scaled * 1000) / 1000;
}

/** Coste del plato en céntimos: suma de cada línea con su aprovecho. Sin precio, esa línea cuenta 0. */
export function dishCost(
  items: { ingredientId: string; quantity: number }[],
  ingredients: {
    id: string;
    priceMinor: number | null;
    yieldPct: number;
  }[],
): number {
  const byId = new Map(ingredients.map((i) => [i.id, i]));
  let total = 0;
  for (const line of items) {
    const ing = byId.get(line.ingredientId);
    if (!ing) continue;
    total += lineCostMinor(line.quantity, ing.priceMinor, ing.yieldPct);
  }
  return Math.round(total);
}

/** «USD 3.00» o, si es negativo, «-USD 2.50». */
export function signedMoney(minor: number, currency: string): string {
  const abs = `${currency} ${(Math.abs(minor) / 100).toFixed(2)}`;
  return minor < 0 ? `-${abs}` : abs;
}

/** Céntimos → texto para un campo de edición («12.50»). */
export function moneyInput(minor: number): string {
  return (minor / 100).toFixed(2);
}
