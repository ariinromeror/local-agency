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

function parseDay(day: string): Date {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d));
}

function isoDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Los 7 días (lunes a domingo) de la semana que contiene `day`. */
export function weekOf(day: string): string[] {
  const date = parseDay(day);
  const sinceMonday = (date.getUTCDay() + 6) % 7;
  const monday = Date.UTC(
    date.getUTCFullYear(),
    date.getUTCMonth(),
    date.getUTCDate() - sinceMonday,
  );
  return Array.from({ length: 7 }, (_, i) =>
    isoDay(new Date(monday + i * 86_400_000)),
  );
}

/** Semanas (lunes a domingo) de un mes «AAAA-MM»; null donde el día es de otro mes. */
export function monthGrid(month: string): (string | null)[][] {
  const first = `${month}-01`;
  const last = new Date(
    Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0),
  );
  const weeks: (string | null)[][] = [];
  let cursor = weekOf(first)[0]!;
  const end = isoDay(last);
  while (cursor <= end) {
    const week = weekOf(cursor);
    weeks.push(week.map((d) => (d.startsWith(month) ? d : null)));
    cursor = shiftDay(week[6]!, 1);
  }
  return weeks;
}

/** Comida (antes de las 17:00) y cena; las canceladas van al final y no suman. */
export function splitTurns(rs: Reservation[]): {
  comida: Reservation[];
  cena: Reservation[];
  comidaPeople: number;
  cenaPeople: number;
} {
  const build = (list: Reservation[]) => {
    const live = list.filter((r) => r.status !== "cancelada");
    const off = list.filter((r) => r.status === "cancelada");
    return {
      items: [...live, ...off],
      people: live.reduce((sum, r) => sum + r.people, 0),
    };
  };
  const comida = build(rs.filter((r) => r.time < "17:00"));
  const cena = build(rs.filter((r) => r.time >= "17:00"));
  return {
    comida: comida.items,
    cena: cena.items,
    comidaPeople: comida.people,
    cenaPeople: cena.people,
  };
}

/** «Hoy» y «Mañana» a partir del día de hoy del negocio. */
export function dayChoice(today: string): { hoy: string; manana: string } {
  return { hoy: today, manana: shiftDay(today, 1) };
}
