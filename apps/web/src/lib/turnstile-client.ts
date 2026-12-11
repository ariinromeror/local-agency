export const TURNSTILE_SCRIPT_URL =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

/**
 * Adds the Turnstile token to the order body under the field the order Worker
 * reads. The token travels in the JSON body, not in a header: a custom header
 * would force a CORS preflight and the Worker only allows `content-type`.
 * Without a token (Turnstile not configured) the order is returned unchanged.
 */
export function withTurnstileToken<T extends object>(
  order: T,
  token: string | null,
): T | (T & { "cf-turnstile-response": string }) {
  const value = token?.trim() ?? "";
  if (value === "") return order;
  return { ...order, "cf-turnstile-response": value };
}

/** Buyer-facing text for the Worker's `turnstile_failed`; null for other errors. */
export function turnstileErrorMessage(code: string): string | null {
  return code === "turnstile_failed"
    ? "No pudimos verificar que eres una persona. Marca la casilla e inténtalo de nuevo."
    : null;
}
