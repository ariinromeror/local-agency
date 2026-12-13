/** Cálculo de «Gastos»: tipos y meses (AAAA-MM). Todo puro. */

export const KINDS = ["luz", "agua", "gas", "nominas", "otros"] as const;
export type ExpenseKind = (typeof KINDS)[number];

const LABELS: Record<ExpenseKind, string> = {
  luz: "Luz",
  agua: "Agua",
  gas: "Gas",
  nominas: "Nóminas",
  otros: "Otros",
};

export function kindLabel(kind: string): string {
  return LABELS[kind as ExpenseKind] ?? kind;
}

const two = (n: number): string => String(n).padStart(2, "0");

/** Mes de hoy («2026-12») con la fecha del ordenador. */
export function currentMonth(now: Date): string {
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}`;
}

/** Día de hoy («2026-12-13») con la fecha del ordenador. */
function today(now: Date): string {
  return `${currentMonth(now)}-${two(now.getDate())}`;
}

/** Mes siguiente (+1) o anterior (-1). */
export function shiftMonth(month: string, step: 1 | -1): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(y, m - 1 + step, 1);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}`;
}

/** «2026-12» → «diciembre 2026». */
export function monthTitle(month: string): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const name = new Intl.DateTimeFormat("es", { month: "long" }).format(
    new Date(y, m - 1, 1),
  );
  return `${name} ${y}`;
}

/** Día propuesto al añadir: hoy si es del mes elegido; si no, el día 1 de ese mes. */
export function defaultDay(month: string, now: Date): string {
  return currentMonth(now) === month ? today(now) : `${month}-01`;
}

/** ¿El día «AAAA-MM-DD» existe de verdad y es de ese mes? */
export function dayInMonth(day: string, month: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !day.startsWith(`${month}-`)) {
    return false;
  }
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const date = new Date(y, m - 1, d);
  return date.getMonth() === m - 1 && date.getDate() === d;
}
