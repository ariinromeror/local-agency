/**
 * Buyer phone normalisation and validation (E.164 without "+"). Split from order.ts (audit AR-07).
 */

export const PHONE_VALIDATION_HINT =
  "Incluye el código de país, ej. 593991234567" as const;

/** Dial codes offered on Nicho A `/checkout` (label shown in UI). */
export const CHECKOUT_DIAL_OPTIONS = [
  { dial: "593", label: "+593" },
  { dial: "34", label: "+34" },
  { dial: "57", label: "+57" },
  { dial: "51", label: "+51" },
  { dial: "58", label: "+58" },
] as const;

/** Strip spaces, dashes, parentheses and leading +. */
function normalizePhoneDigits(input: string): string {
  return String(input ?? "")
    .trim()
    .replace(/[\s\-().+]/g, "");
}

export type PhoneValidation =
  { valid: true; digits: string } | { valid: false; error: string };

/**
 * E.164 without "+": digits only, length 8–15 (country code included).
 */
export function validatePhoneNumber(phone: string): PhoneValidation {
  const digits = normalizePhoneDigits(phone);
  if (!/^\d+$/.test(digits)) {
    return { valid: false, error: PHONE_VALIDATION_HINT };
  }
  if (digits.length < 8 || digits.length > 15) {
    return { valid: false, error: PHONE_VALIDATION_HINT };
  }
  return { valid: true, digits };
}

/**
 * Build buyer phone from checkout dial + local national number.
 * Result is E.164 without "+". Local digits alone must be 8–15; full number ≤ 15.
 */
export function composeBuyerPhone(
  dialCode: string,
  localNumber: string,
): PhoneValidation {
  const dial = normalizePhoneDigits(dialCode);
  const local = normalizePhoneDigits(localNumber);
  if (!/^\d{1,3}$/.test(dial)) {
    return { valid: false, error: PHONE_VALIDATION_HINT };
  }
  if (!/^\d+$/.test(local)) {
    return { valid: false, error: PHONE_VALIDATION_HINT };
  }
  if (local.length < 8 || local.length > 15) {
    return { valid: false, error: PHONE_VALIDATION_HINT };
  }
  return validatePhoneNumber(`${dial}${local}`);
}

/** Mask for DEV logs only (never log full buyer phone in production). */
export function maskPhoneDigits(digits: string): string {
  const d = normalizePhoneDigits(digits);
  if (d.length <= 4) {
    return "****";
  }
  return `${d.slice(0, 3)}***${d.slice(-2)}`;
}
