import { addDays, isDay } from "@local-saas-engine/core/local-day";

/** Listas fijas, no `Intl`: así el texto es el mismo en cualquier aparato. Lunes primero. */
const WEEKDAYS = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"] as const;
const MONTHS = [
  "ene",
  "feb",
  "mar",
  "abr",
  "may",
  "jun",
  "jul",
  "ago",
  "sep",
  "oct",
  "nov",
  "dic",
] as const;

/** «mar 10 nov»: día de la semana y mes abreviados, en minúsculas, sin punto y sin cero delante. */
export function dayLabel(day: string): string {
  if (!isDay(day)) return day;
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const weekday =
    WEEKDAYS[(new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7]!;
  return `${weekday} ${d} ${MONTHS[m - 1]!}`;
}

/** «Hoy», «Ayer» o la etiqueta del día. `today` es el día de hoy del negocio. */
export function dayTitle(day: string, today: string): string {
  if (day === today) return "Hoy";
  if (day === addDays(today, -1)) return "Ayer";
  return dayLabel(day);
}
