/** Lógica pura de la pantalla de entrada (sin DOM ni red). */

const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Recorta espacios y pasa a minúsculas: así «Ana@Gmail.COM » y «ana@gmail.com» son el mismo correo. */
export function normalizeEmail(raw: string): string {
  return raw.trim().toLowerCase();
}

const MAX_EMAIL_LENGTH = 254;

/** Forma básica de un correo (algo@dominio.ext, hasta 254 caracteres). La comprobación de verdad la hace Supabase al enviar. */
export function isEmail(value: string): boolean {
  return value.length <= MAX_EMAIL_LENGTH && EMAIL_SHAPE.test(value);
}

/** Lo que se escribe en el campo del código: solo dígitos y máximo 6. */
export function cleanOtp(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, 6);
}

const GENERIC_LOGIN_ERROR =
  "No pudimos conectar. Revisa tu internet y vuelve a intentarlo.";

/** Códigos de error de Supabase Auth con su texto. Se comparan EXACTOS. */
const LOGIN_ERROR_TEXT = new Map<string, string>([
  [
    "otp_disabled",
    "Ese correo no tiene acceso. Revisa que esté bien escrito o pídele acceso a la agencia.",
  ],
  ["otp_expired", "El código no es correcto o ya caducó. Pide uno nuevo."],
  [
    "over_email_send_rate_limit",
    "Pediste muchos códigos seguidos. Espera unos minutos y vuelve a intentarlo.",
  ],
  [
    "email_address_not_authorized",
    "Todavía no podemos enviar códigos a ese correo. Escribe a la agencia.",
  ],
]);

/** Texto en español para un error de `signInWithOtp` / `verifyOtp`. */
export function loginErrorText(
  err: { code?: string; status?: number } | null,
): string {
  const code = err?.code;
  return (code && LOGIN_ERROR_TEXT.get(code)) || GENERIC_LOGIN_ERROR;
}
