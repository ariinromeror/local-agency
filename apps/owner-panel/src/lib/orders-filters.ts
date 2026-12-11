import { addDays, dayInZone, isDay } from "@local-saas-engine/core/local-day";
import type { OwnerOrder } from "./orders-types";

export type OrdersFilters = {
  status: "all" | "new" | "confirmed";
  day: "all" | "today" | "yesterday" | "pick";
  pickedDay: string;
  q: string;
  sort: "newest" | "oldest";
};

/** Lo que se ve al abrir Pedidos: los nuevos, de todos los días, sin buscar. */
export const DEFAULT_FILTERS: OrdersFilters = {
  status: "new",
  day: "all",
  pickedDay: "",
  q: "",
  sort: "newest",
};

/**
 * La consulta de `GET /orders` para esos filtros. «Hoy» y «Ayer» se calculan en cada llamada con
 * la hora de `nowMs` y la zona del negocio (así una pantalla abierta pasada la medianoche no se
 * queda con el día de ayer).
 */
export function ordersQuery(
  f: OrdersFilters,
  nowMs: number,
  timeZone: string,
): string {
  const params = new URLSearchParams({ status: f.status, sort: f.sort });
  const today = dayInZone(nowMs, timeZone);
  if (f.day === "today") params.set("day", today);
  else if (f.day === "yesterday") params.set("day", addDays(today, -1));
  else if (f.day === "pick" && isDay(f.pickedDay))
    params.set("day", f.pickedDay);
  const q = f.q.trim();
  if (q !== "") params.set("q", q);
  return params.toString();
}

/** Para abrir `/pedidos#PED-XXXX`: todos los estados y el código en el buscador. */
export function filtersForCode(code: string): OrdersFilters {
  return { ...DEFAULT_FILTERS, status: "all", q: code };
}

export function isDefaultFilters(f: OrdersFilters): boolean {
  return (
    f.status === DEFAULT_FILTERS.status &&
    f.day === DEFAULT_FILTERS.day &&
    // La fecha solo cuenta con «Elegir día»; si se descartó, no es un filtro.
    (f.day !== "pick" || f.pickedDay === DEFAULT_FILTERS.pickedDay) &&
    f.q.trim() === DEFAULT_FILTERS.q &&
    f.sort === DEFAULT_FILTERS.sort
  );
}

/** Agrupa por el día del negocio (no el del aparato), en el orden en que llegan los pedidos. */
export function groupByDay(
  orders: OwnerOrder[],
  timeZone: string,
): { day: string; orders: OwnerOrder[] }[] {
  const groups: { day: string; orders: OwnerOrder[] }[] = [];
  for (const order of orders) {
    const day = dayInZone(order.createdAt, timeZone);
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.orders.push(order);
    else groups.push({ day, orders: [order] });
  }
  return groups;
}

export function resultText(count: number): string {
  return count === 1 ? "1 pedido" : `${count} pedidos`;
}

export function moreText(sort: OrdersFilters["sort"]): string {
  const which = sort === "newest" ? "recientes" : "antiguos";
  return `Mostrando los 50 más ${which}. Afina con el día o el buscador.`;
}

export function emptyText(f: OrdersFilters): string {
  return isDefaultFilters(f)
    ? "No hay pedidos nuevos. Cuando llegue uno, aparece aquí."
    : "No hay pedidos con estos filtros";
}
