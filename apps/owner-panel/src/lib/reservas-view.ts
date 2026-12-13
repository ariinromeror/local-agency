import type { Reservation } from "./reservas-data";

/** Textos y cuentas de «Reservas». Todo puro. */

export type ChipTone = "ok" | "warn" | "info" | "off";

const CHIPS: Record<string, { label: string; tone: ChipTone }> = {
  pendiente: { label: "Pendiente", tone: "warn" },
  confirmada: { label: "Confirmada", tone: "info" },
  llego: { label: "Llegó", tone: "ok" },
  cancelada: { label: "Cancelada", tone: "off" },
};

export function statusChip(status: string): { label: string; tone: ChipTone } {
  return CHIPS[status] ?? { label: status, tone: "off" };
}

/** «21:00 · Ana · 4 personas». */
export function reservationLine(r: Reservation): string {
  const people = r.people === 1 ? "1 persona" : `${r.people} personas`;
  return `${r.time} · ${r.name} · ${people}`;
}

/** Día anterior (-1) o siguiente (+1) de «AAAA-MM-DD», sin depender de la zona del ordenador. */
export function shiftDay(day: string, step: 1 | -1): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d + step)).toISOString().slice(0, 10);
}

/** «Hoy, lunes 14» si es el día de hoy del negocio; si no, «domingo 13». */
export function dayTitle(day: string, today: string): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const text = new Intl.DateTimeFormat("es", {
    weekday: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, d)));
  return day === today ? `Hoy, ${text}` : text;
}

/** Enlace para llamar: `tel:+34600111222`. */
export function telHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}
