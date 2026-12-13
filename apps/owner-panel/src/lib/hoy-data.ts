import { ownerFetch } from "./api";
import type { Reservation } from "./reservas-data";

/** Las cifras de un día o de un mes, calculadas por el servidor (una sola fuente: D8). */
export type Summary = {
  soldMinor: number;
  dishesSold: number;
  ingredientsCostMinor: number;
  expensesMinor: number;
  boughtMinor: number;
  earnedMinor: number;
  reservations: number;
};

type Alert = {
  kind: "sin-ingrediente" | "plato-rojo" | "reserva-pendiente";
  text: string;
  href: string;
};

export type Today = {
  day: string;
  summary: Summary;
  reservations: Reservation[];
  alerts: Alert[];
};

export const fetchToday = (): Promise<Today> => ownerFetch("/kitchen/today");
