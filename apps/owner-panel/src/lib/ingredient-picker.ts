import type { Ingredient } from "./ingredientes-data";
import type { IngredientUnit } from "./platos-calc";
import type { WrittenUnit } from "./written-quantity";

/** Un ingrediente que no existe y se crea al guardar el plato. */
export type PendingIngredient = {
  name: string;
  unit: IngredientUnit;
  priceMinor: number | null;
};

/** Sin acentos, sin mayúsculas, sin espacios de más. */
function plain(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
}

/** Hasta 6 ingredientes que encajan con lo escrito: el nombre exacto, luego los que empiezan igual, luego los que lo contienen. */
export function matchIngredients(
  query: string,
  ingredients: Ingredient[],
): Ingredient[] {
  const q = plain(query);
  if (q === "") return [];
  const rank = (i: Ingredient): number => {
    const n = plain(i.name);
    if (n === q) return 0;
    if (n.startsWith(q)) return 1;
    return n.includes(q) ? 2 : 3;
  };
  return ingredients
    .map((i) => ({ i, r: rank(i) }))
    .filter((x) => x.r < 3)
    .sort((a, b) => a.r - b.r)
    .slice(0, 6)
    .map((x) => x.i);
}

/** ¿Se puede ofrecer «Crear "<nombre>"»? No si está vacío o ya existe con ese nombre. */
export function canCreate(query: string, ingredients: Ingredient[]): boolean {
  const q = plain(query);
  return q !== "" && !ingredients.some((i) => plain(i.name) === q);
}

/** Unidad de compra que sugiere lo escrito: g/kg → kg, ml/l → l, el resto → ud. */
export function unitForWritten(unit: WrittenUnit | null): IngredientUnit {
  if (unit === "g" || unit === "kg") return "kg";
  if (unit === "ml" || unit === "l") return "l";
  return "ud";
}
