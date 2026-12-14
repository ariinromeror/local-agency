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

/** Día anterior (-1), siguiente (+1) o a `step` días de «AAAA-MM-DD», sin depender de la zona del ordenador. */
export function shiftDay(day: string, step: number): string {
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

/** «diciembre 2026» a partir de un día o de «AAAA-MM». */
export function monthTitle(dayOrMonth: string): string {
  const [y, m] = dayOrMonth.split("-").map(Number) as [number, number];
  const month = new Intl.DateTimeFormat("es", {
    month: "long",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(y, m - 1, 1)));
  return `${month} ${y}`;
}

/** «Sábado 19 · 5 reservas · 26 personas» (las canceladas no cuentan). */
export function daySummary(
  day: string,
  today: string,
  rs: Reservation[],
): string {
  const title = dayTitle(day, today);
  const head = title.charAt(0).toUpperCase() + title.slice(1);
  const live = rs.filter((r) => r.status !== "cancelada");
  if (live.length === 0) return head;
  const people = live.reduce((sum, r) => sum + r.people, 0);
  const n = live.length === 1 ? "1 reserva" : `${live.length} reservas`;
  const p = people === 1 ? "1 persona" : `${people} personas`;
  return `${head} · ${n} · ${p}`;
}

const WEEKDAY_LETTERS = ["L", "M", "X", "J", "V", "S", "D"] as const;

/** Lo que se ve en cada casilla de la semana o del mes: letra, número del día y personas. */
export function dayStripLabel(
  day: string,
  people: number,
): { weekday: string; number: string; people: string } {
  return {
    weekday: WEEKDAY_LETTERS[(parseDay(day).getUTCDay() + 6) % 7]!,
    number: String(Number(day.slice(8, 10))),
    people: people > 0 ? String(people) : "—",
  };
}
