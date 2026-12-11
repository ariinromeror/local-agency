/** Lo más alto que se puede poner de tope (el mismo límite que pone la base). */
const PHOTO_QUOTA_MAX = 5000;

/** «340 de 1400 fotos usadas». */
export function photoQuotaText(used: number, quota: number): string {
  return `${used} de ${quota} fotos usadas`;
}

export type QuotaResult =
  { ok: true; value: number } | { ok: false; message: string };

/** El tope que escribió la persona: entero de 0 a 5000 y no menor que las fotos que ya tiene. */
export function parseQuota(text: string, used: number): QuotaResult {
  const clean = text.trim();
  if (!/^\d{1,5}$/.test(clean) || Number(clean) > PHOTO_QUOTA_MAX) {
    return {
      ok: false,
      message: `Tope de fotos: un número entero de 0 a ${PHOTO_QUOTA_MAX}.`,
    };
  }
  const value = Number(clean);
  if (value < used) {
    return {
      ok: false,
      message: `Ya tiene ${used} ${used === 1 ? "foto" : "fotos"}: el tope no puede ser menor.`,
    };
  }
  return { ok: true, value };
}
