/** Momento con precisión de microsegundos (`Date` solo llega a milisegundos). */
type Moment = { ms: number; micros: number };

/** Lee un texto de fecha de Postgres (`…:00.123456+00:00`) sin perder los microsegundos. */
export function parsePgMoment(text: string | null): Moment | null {
  if (text === null) return null;
  const m = /^(.*?:\d{2})\.(\d+)(.*)$/.exec(text);
  const digits = m ? m[2]!.padEnd(6, "0") : "000000";
  const base = m ? `${m[1]}.${digits.slice(0, 3)}${m[3]}` : text;
  const ms = Date.parse(base);
  if (Number.isNaN(ms)) return null;
  return { ms, micros: Number(digits.slice(3, 6)) };
}

function isAfter(a: Moment, b: Moment): boolean {
  return a.ms > b.ms || (a.ms === b.ms && a.micros > b.micros);
}

/**
 * ¿Hay cambios del panel sin publicar? Sí si el negocio tiene una marca de cambio y (nunca se
 * publicó o el cambio es posterior a la última publicación). Misma regla en `owner-api` y en el CRM.
 */
export function isPanelChangePending(
  changedAt: string | null,
  startedAt: string | null,
): boolean {
  const changed = parsePgMoment(changedAt);
  if (!changed) return false;
  const started = parsePgMoment(startedAt);
  return !started || isAfter(changed, started);
}
