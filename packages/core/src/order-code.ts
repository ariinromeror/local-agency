/**
 * Order and appointment codes (PED-/CIT-). Split from order.ts (audit AR-07).
 */

const ORDER_CODE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const ORDER_CODE_BODY_LENGTH = 8;

/**
 * Cryptographically secure number in [0, 1): 32 random bits from `crypto.getRandomValues`
 * (browser, Cloudflare Workers and Node 22). `Math.random` is predictable, and a guessed
 * code could make the order worker discard someone else's order as a duplicate (audit V-12).
 * The modulo bias over 36 symbols is below 1e-8 per draw.
 */
function secureRandom(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0]! / 0x1_0000_0000;
}

/**
 * PED- + 8 chars (A–Z, 0–9). Client-only generation; n8n dedupes by code later.
 */
export function generateOrderCode(random: () => number = secureRandom): string {
  let body = "";
  for (let i = 0; i < ORDER_CODE_BODY_LENGTH; i += 1) {
    const idx = Math.floor(random() * ORDER_CODE_ALPHABET.length);
    body += ORDER_CODE_ALPHABET[idx]!;
  }
  return `PED-${body}`;
}

/**
 * CIT- + 8 chars (A–Z, 0–9). Appointment codes (ADR-017). Never AI-generated.
 */
export function generateAppointmentCode(
  random: () => number = secureRandom,
): string {
  let body = "";
  for (let i = 0; i < ORDER_CODE_BODY_LENGTH; i += 1) {
    const idx = Math.floor(random() * ORDER_CODE_ALPHABET.length);
    body += ORDER_CODE_ALPHABET[idx]!;
  }
  return `CIT-${body}`;
}
