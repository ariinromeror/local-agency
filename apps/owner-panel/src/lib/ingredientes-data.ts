import { ownerFetch } from "./api";
import type { IngredientUnit } from "./platos-calc";

/** Un ingrediente como lo manda owner-api (Paso 3). */
export type Ingredient = {
  id: string;
  name: string;
  unit: IngredientUnit;
  priceMinor: number | null;
  yieldPct: number;
  buyAt: string | null;
};
export type IngredientBody = Pick<
  Ingredient,
  "name" | "unit" | "priceMinor" | "yieldPct" | "buyAt"
>;

export type StockItem = {
  ingredientId: string;
  tracked: boolean;
  onHand: number;
  minQuantity: number | null;
};
export type DishUse = { items: { ingredientId: string }[] };
export type PurchaseItem = {
  ingredientId: string;
  quantity: number;
  totalMinor: number | null;
};

const send = (method: string, body?: unknown): RequestInit => ({
  method,
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

export const INGREDIENTS_PATH = "/kitchen/ingredients";
export const STOCK_PATH = "/kitchen/stock";
export const DISHES_PATH = "/kitchen/dishes";

export const fetchIngredients = (): Promise<{ ingredients: Ingredient[] }> =>
  ownerFetch(INGREDIENTS_PATH);
export const fetchStock = (): Promise<{ items: StockItem[] }> =>
  ownerFetch(STOCK_PATH);
export const createIngredient = (b: IngredientBody): Promise<Ingredient> =>
  ownerFetch(INGREDIENTS_PATH, send("POST", b));
export const updateIngredient = (
  id: string,
  b: IngredientBody,
): Promise<Ingredient> =>
  ownerFetch(`${INGREDIENTS_PATH}/${encodeURIComponent(id)}`, send("PUT", b));
export const deleteIngredient = (id: string): Promise<{ status: "deleted" }> =>
  ownerFetch(`${INGREDIENTS_PATH}/${encodeURIComponent(id)}`, send("DELETE"));
export const setIngredientMin = (
  id: string,
  minQuantity: number | null,
): Promise<unknown> =>
  ownerFetch(
    `${INGREDIENTS_PATH}/${encodeURIComponent(id)}/min`,
    send("PUT", { minQuantity }),
  );
export const countStock = (
  counts: { ingredientId: string; quantity: number }[],
): Promise<unknown> =>
  ownerFetch("/kitchen/stock/count", send("POST", { counts }));
export const savePurchases = (items: PurchaseItem[]): Promise<unknown> =>
  ownerFetch("/kitchen/purchases/batch", send("POST", { items }));
