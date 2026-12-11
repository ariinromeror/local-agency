import { isEmail, normalizeEmail } from "./login";

/**
 * La app instalada en iPhone puede recargarse mientras el dueño va a su correo a copiar el código.
 * Se recuerda el correo 15 minutos para volver directo al campo del código. Es solo el correo
 * (nunca el código ni la sesión) y se borra al entrar o al pedir «Usar otro correo».
 */

const KEY = "panel-login-pending";
const PENDING_LOGIN_TTL_MS = 15 * 60_000;

export type PendingLogin = { email: string; sentAt: number };

export function savePendingLogin(
  storage: Pick<Storage, "setItem">,
  email: string,
  now: number,
): void {
  try {
    storage.setItem(
      KEY,
      JSON.stringify({ email: normalizeEmail(email), sentAt: now }),
    );
  } catch {
    /* sin almacenamiento (modo privado): el dueño solo tendrá que escribir el correo otra vez */
  }
}

export function clearPendingLogin(storage: Pick<Storage, "removeItem">): void {
  try {
    storage.removeItem(KEY);
  } catch {
    /* nada que borrar */
  }
}

/** El correo pendiente, o `null` si no hay, venció (15 min) o lo guardado no tiene sentido (y lo borra). */
export function readPendingLogin(
  storage: Pick<Storage, "getItem" | "removeItem">,
  now: number,
): PendingLogin | null {
  try {
    const raw = storage.getItem(KEY);
    if (raw === null) return null;
    const value: unknown = JSON.parse(raw);
    const record =
      value !== null && typeof value === "object"
        ? (value as Record<string, unknown>)
        : null;
    const email = record?.["email"];
    const sentAt = record?.["sentAt"];
    if (
      typeof email === "string" &&
      isEmail(email) &&
      typeof sentAt === "number" &&
      Number.isFinite(sentAt) &&
      sentAt <= now &&
      now - sentAt <= PENDING_LOGIN_TTL_MS
    ) {
      return { email, sentAt };
    }
  } catch {
    /* se trata como «no hay nada» */
  }
  clearPendingLogin(storage);
  return null;
}
