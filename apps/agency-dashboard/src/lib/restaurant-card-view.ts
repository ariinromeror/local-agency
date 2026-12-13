import type { RestaurantCard } from "./api";

/** Textos de la ficha del restaurante en el CRM. Solo texto: ninguna cuenta del negocio se hace aquí. */

const DAY_MS = 86_400_000;

/** «nunca», «hoy», «hace 1 día», «hace 2 días». */
export function lastSeenText(iso: string | null, now: number): string {
  if (iso === null) return "nunca";
  const at = Date.parse(iso);
  if (Number.isNaN(at)) return "nunca";
  const days = Math.floor((now - at) / DAY_MS);
  if (days < 1) return "hoy";
  return days === 1 ? "hace 1 día" : `hace ${days} días`;
}

/** 3600 → «36,00 USD»; negativo con el signo «−». */
export function moneyText(minor: number, currency: string): string {
  const abs = Math.abs(minor);
  const units = Math.floor(abs / 100);
  const cents = String(abs % 100).padStart(2, "0");
  return `${minor < 0 ? "−" : ""}${units},${cents} ${currency}`;
}

export type CardRow = { label: string; value: string };

export function cardRows(card: RestaurantCard, now: number): CardRow[] {
  return [
    {
      label: "Vendió este mes",
      value: moneyText(card.soldMinor, card.currency),
    },
    {
      label: "Ganó este mes",
      value: moneyText(card.earnedMinor, card.currency),
    },
    { label: "Reservas del mes", value: String(card.reservations) },
    {
      label: "Entró por última vez",
      value: lastSeenText(card.lastSeenAt, now),
    },
  ];
}
