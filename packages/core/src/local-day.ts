/**
 * Días «del negocio»: las cuentas de «hoy», «ayer», semana y mes se hacen con la zona horaria del
 * negocio (countries.timezone), nunca con la del celular ni la del servidor. Las usan owner-api y el
 * panel, para que los dos hablen del mismo día.
 *
 * Los días son texto `YYYY-MM-DD`. La aritmética de fechas usa solo `Date.UTC` y `getUTC*`, así no
 * depende de la zona del proceso.
 */

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;
/** Años admitidos: con otros, sumar un día podría dar un año de 5 cifras o anterior a 1970. */
const MIN_YEAR = 1970;
const MAX_YEAR = 2999;

function parseDay(day: string): number | null {
  const m = DAY_RE.exec(day);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const date = Number(m[3]);
  if (year < MIN_YEAR || year > MAX_YEAR) return null;
  const ms = Date.UTC(year, month - 1, date);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== date
  ) {
    return null;
  }
  return ms;
}

function formatDay(ms: number): string {
  const d = new Date(ms);
  const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${String(d.getUTCFullYear()).padStart(4, "0")}-${mm}-${dd}`;
}

function mustParse(day: string): number {
  const ms = parseDay(day);
  if (ms === null) throw new RangeError(`Día inválido: ${day}`);
  return ms;
}

/** Formato `YYYY-MM-DD` y fecha que existe. */
export function isDay(value: string): boolean {
  return parseDay(value) !== null;
}

/** Suma `n` días (negativo resta) a un día `YYYY-MM-DD`. */
export function addDays(day: string, n: number): string {
  return formatDay(mustParse(day) + n * MS_PER_DAY);
}

/** Días de `from` a `to` (negativo si `to` va antes). */
export function dayDiff(from: string, to: string): number {
  return Math.round((mustParse(to) - mustParse(from)) / MS_PER_DAY);
}

/** Crear un `Intl.DateTimeFormat` es caro y una pantalla pide decenas de días: uno por zona. */
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

function wallClockParts(t: number, timeZone: string): Record<string, number> {
  const parts = formatterFor(timeZone).formatToParts(new Date(t));
  const out: Record<string, number> = {};
  for (const p of parts) {
    if (p.type !== "literal") out[p.type] = Number(p.value);
  }
  return out;
}

/** Desfase (ms) de la zona respecto de UTC en el instante `t`: hora de pared leída como UTC menos `t`. */
function offsetAt(t: number, timeZone: string): number {
  const p = wallClockParts(t, timeZone);
  const asUtc = Date.UTC(
    p["year"]!,
    p["month"]! - 1,
    p["day"]!,
    p["hour"]!,
    p["minute"]!,
    p["second"]!,
  );
  // `t` puede traer milisegundos; la hora de pared no.
  return asUtc - Math.floor(t / 1000) * 1000;
}

function localMidnight(day: string, timeZone: string): number {
  const g = mustParse(day);
  // Dos pasadas: el desfase de la medianoche puede ser distinto del de `g` en un cambio de hora.
  const t = g - offsetAt(g - offsetAt(g, timeZone), timeZone);
  if (dayInZone(t, timeZone) === day) return t;
  // El cambio de hora cae a medianoche y esa hora no existe (p. ej. Santiago de Chile):
  // el día empieza en el instante del salto, que se calcula con el desfase de antes del salto.
  return g - offsetAt(t - 3_600_000, timeZone);
}

/** Instantes UTC (ISO) de la medianoche local de `day` y de la del día siguiente. */
export function localDayBounds(
  day: string,
  timeZone: string,
): { from: string; to: string } {
  return {
    from: new Date(localMidnight(day, timeZone)).toISOString(),
    to: new Date(localMidnight(addDays(day, 1), timeZone)).toISOString(),
  };
}

/** El día `YYYY-MM-DD` de un instante (milisegundos o texto ISO) en esa zona horaria. */
export function dayInZone(instant: number | string, timeZone: string): string {
  const t = typeof instant === "number" ? instant : Date.parse(instant);
  const p = wallClockParts(t, timeZone);
  return formatDay(Date.UTC(p["year"]!, p["month"]! - 1, p["day"]!));
}

/** La hora `HH:MM` de un instante (milisegundos o texto ISO) en esa zona horaria. */
export function timeInZone(instant: number | string, timeZone: string): string {
  const t = typeof instant === "number" ? instant : Date.parse(instant);
  const p = wallClockParts(t, timeZone);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(p["hour"]!)}:${pad(p["minute"]!)}`;
}
