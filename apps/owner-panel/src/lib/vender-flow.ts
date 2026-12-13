import type { Shortage } from "./vender-view";
import { saleToast } from "./vender-view";

/** Lo que «Vender» necesita del servidor (se pasa de fuera para poder probarlo sin red). */
export type SaleApi = {
  sell(dishId: string): Promise<{ saleId: string; shortage: Shortage[] }>;
  undo(saleId: string): Promise<unknown>;
};

export type LastSale = { saleId: string; dishId: string; dishName: string };

/**
 * Un toque = una venta. Guarda el contador de hoy de cada plato y la última venta, que se puede
 * deshacer. Si el servidor falla, nada cambia y el error sube para que la pantalla lo cuente.
 */
export function createVenderFlow(
  api: SaleApi,
  initial: Record<string, number>,
) {
  const counts: Record<string, number> = { ...initial };
  let last: LastSale | null = null;

  return {
    counts: (): Record<string, number> => ({ ...counts }),
    last: (): LastSale | null => last,
    async tap(dish: { id: string; name: string }): Promise<{ toast: string }> {
      const sale = await api.sell(dish.id);
      counts[dish.id] = (counts[dish.id] ?? 0) + 1;
      last = { saleId: sale.saleId, dishId: dish.id, dishName: dish.name };
      return {
        toast: saleToast({ dishName: dish.name, shortage: sale.shortage }),
      };
    },
    async undoLast(): Promise<boolean> {
      if (last === null) return false;
      const target = last;
      await api.undo(target.saleId);
      counts[target.dishId] = Math.max(0, (counts[target.dishId] ?? 0) - 1);
      last = null;
      return true;
    },
    clearLast(): void {
      last = null;
    },
  };
}
