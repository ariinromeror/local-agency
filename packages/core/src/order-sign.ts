/**
 * Node-only order HMAC. Do not import from browser bundles (Worker/n8n in 4T).
 */

import { createHmac } from "node:crypto";
import { orderSignatureSchema, type OrderSignature } from "./order.js";

/**
 * HMAC-SHA256 hex over `{timestamp}.{message}`.
 * Requires a non-empty secret; never returns an empty or default signature.
 */
export function signOrder(
  message: string,
  timestamp: number,
  secret: string,
): OrderSignature {
  if (typeof secret !== "string" || secret.trim() === "") {
    throw new Error("signOrder requires a non-empty secret");
  }
  if (!Number.isFinite(timestamp) || timestamp <= 0) {
    throw new Error("signOrder requires a positive timestamp");
  }
  const payload = `${timestamp}.${message}`;
  const signature = createHmac("sha256", secret)
    .update(payload, "utf8")
    .digest("hex");
  return orderSignatureSchema.parse({ signature, timestamp });
}
