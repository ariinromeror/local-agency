import {
  addDays,
  dayDiff,
  dayInZone,
  isDay,
} from "@local-saas-engine/core/local-day";
import { apiErrorText } from "./api";

export type SalesPreset = "today" | "week" | "month";

/** Most days a range may span, counting both ends (el mismo tope que `owner-api`). */
const MAX_RANGE_DAYS = 366;

/**
 * El rango de un botón rápido, en días del negocio. «Hoy» sale de `nowMs` en cada llamada, no de
 * cuando se abrió la pantalla. Semana: del lunes a hoy. Mes: del día 1 a hoy.
 */
export function presetRange(
  preset: SalesPreset,
  nowMs: number,
  timeZone: string,
): { from: string; to: string } {
  const today = dayInZone(nowMs, timeZone);
  if (preset === "today") return { from: today, to: today };
  if (preset === "month") return { from: `${today.slice(0, 8)}01`, to: today };
  const [y, m, d] = today.split("-").map(Number) as [number, number, number];
  const sinceMonday = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  return { from: addDays(today, -sinceMonday), to: today };
}

/** Por qué «Elegir fechas» no se puede pedir todavía; `null` si está bien. */
export function customRangeError(from: string, to: string): string | null {
  if (!isDay(from) || !isDay(to)) return "Elige las dos fechas.";
  const diff = dayDiff(from, to);
  if (diff < 0 || diff > MAX_RANGE_DAYS - 1) {
    return apiErrorText("invalid_range");
  }
  return null;
}
