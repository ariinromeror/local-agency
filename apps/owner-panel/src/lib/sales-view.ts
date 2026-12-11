import { dayLabel } from "./day-text";
import { moneyText } from "./orders-view";

export type SalesDay = { day: string; count: number; totalMinor: number };
export type SalesResult = {
  from: string;
  to: string;
  count: number;
  totalMinor: number;
  days: SalesDay[];
};

export const NO_SALES_TEXT = "No hay ventas confirmadas en estas fechas.";

/** «1 pedido confirmado» / «32 pedidos confirmados». */
export function salesCountText(count: number): string {
  return count === 1 ? "1 pedido confirmado" : `${count} pedidos confirmados`;
}

/** «lun 9 nov · 5 pedidos · USD 48.00». */
export function salesDayText(d: SalesDay, currency: string): string {
  const orders = d.count === 1 ? "1 pedido" : `${d.count} pedidos`;
  return `${dayLabel(d.day)} · ${orders} · ${moneyText(d.totalMinor, currency)}`;
}

/** La línea «Hoy» de Inicio: «3 confirmados · USD 19.00». */
export function todayText(
  count: number,
  totalMinor: number,
  currency: string,
): string {
  const confirmed = count === 1 ? "1 confirmado" : `${count} confirmados`;
  return `${confirmed} · ${moneyText(totalMinor, currency)}`;
}
