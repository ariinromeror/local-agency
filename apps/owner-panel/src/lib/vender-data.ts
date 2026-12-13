import { ownerFetch } from "./api";
import type { Shortage } from "./vender-view";

/** Raciones vendidas hoy de cada plato (el servidor da el día del negocio). */
export const SALES_TODAY_PATH = "/kitchen/sales";
export type SalesToday = { day: string; counts: Record<string, number> };

export const sellDish = (
  dishId: string,
): Promise<{ saleId: string; shortage: Shortage[] }> =>
  ownerFetch("/kitchen/sales", {
    method: "POST",
    body: JSON.stringify({ dishId }),
  });

export const undoSale = (saleId: string): Promise<{ id: string }> =>
  ownerFetch(`/kitchen/sales/${encodeURIComponent(saleId)}`, {
    method: "DELETE",
  });
