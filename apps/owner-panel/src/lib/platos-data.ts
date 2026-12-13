import type { Verdict } from "@local-saas-engine/core/kitchen-verdict";
import { ownerFetch } from "./api";
import type { IngredientUnit } from "./platos-calc";

export type Ingredient = {
  id: string;
  name: string;
  unit: IngredientUnit;
  priceMinor: number;
};
export type IngredientBody = Pick<Ingredient, "name" | "unit" | "priceMinor">;
type DishLine = { ingredientId: string; quantity: number };
export type Dish = {
  id: string;
  name: string;
  salePriceMinor: number;
  items: DishLine[];
  /** «Se ve en la web». */
  showOnWeb: boolean;
};
export type DishBody = Pick<
  Dish,
  "name" | "salePriceMinor" | "items" | "showOnWeb"
>;

const send = (method: string, body?: unknown): RequestInit => ({
  method,
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

export const fetchIngredients = (): Promise<{ ingredients: Ingredient[] }> =>
  ownerFetch("/kitchen/ingredients");
export const createIngredient = (b: IngredientBody): Promise<Ingredient> =>
  ownerFetch("/kitchen/ingredients", send("POST", b));
export const updateIngredient = (
  id: string,
  b: IngredientBody,
): Promise<Ingredient> =>
  ownerFetch(`/kitchen/ingredients/${encodeURIComponent(id)}`, send("PUT", b));
export const deleteIngredient = (id: string): Promise<{ status: "deleted" }> =>
  ownerFetch(`/kitchen/ingredients/${encodeURIComponent(id)}`, send("DELETE"));

export const fetchDishes = (): Promise<{ dishes: Dish[] }> =>
  ownerFetch("/kitchen/dishes");
export const createDish = (b: DishBody): Promise<{ id: string }> =>
  ownerFetch("/kitchen/dishes", send("POST", b));
export const updateDish = (id: string, b: DishBody): Promise<{ id: string }> =>
  ownerFetch(`/kitchen/dishes/${encodeURIComponent(id)}`, send("PUT", b));
export const deleteDish = (id: string): Promise<{ status: "deleted" }> =>
  ownerFetch(`/kitchen/dishes/${encodeURIComponent(id)}`, send("DELETE"));

type DishVerdict = {
  id: string;
  name: string;
  salePriceMinor: number;
  verdict: Verdict;
};
export type Verdicts = {
  fixedCostsMinor: number;
  dishesPerMonth: number | null;
  askEstimate: boolean;
  dishes: DishVerdict[];
};

export const fetchVerdicts = (): Promise<Verdicts> =>
  ownerFetch("/kitchen/verdicts");
export const saveEstimate = (
  monthlyDishesEstimate: number,
): Promise<{ monthlyDishesEstimate: number }> =>
  ownerFetch("/kitchen/settings", send("PUT", { monthlyDishesEstimate }));
