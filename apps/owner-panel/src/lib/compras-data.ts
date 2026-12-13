import { ownerFetch } from "./api";
import type { PurchaseBody } from "./compras-view";
import type { IngredientUnit } from "./platos-calc";

export type StockItem = {
  ingredientId: string;
  name: string;
  unit: IngredientUnit;
  tracked: boolean;
  onHand: number;
  minQuantity: number | null;
  toBuy: boolean;
};

export const STOCK_PATH = "/kitchen/stock";

export const savePurchase = (b: PurchaseBody): Promise<{ id: string }> =>
  ownerFetch("/kitchen/purchases", { method: "POST", body: JSON.stringify(b) });
