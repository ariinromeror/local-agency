/**
 * Web order → n8n TG-01 HMAC gate (same message format as Apps Script CAT-01).
 * Message: `{X-Timestamp}.{rawBody}` · HMAC-SHA256 hex · skew ≤ 300s.
 * Secret never ships in the Astro bundle — only Worker / ops gateway / n8n.
 */

import { createHmac, timingSafeEqual } from "node:crypto";

const ORDER_WEBHOOK_HMAC_MAX_SKEW_SEC = 300 as const;
const ORDER_WEBHOOK_HMAC_PLACEHOLDER = "__SET_IN_N8N_UI__" as const;

type OrderWebhookHmacFailureReason =
  | "missing_headers"
  | "timestamp"
  | "signature"
  | "missing_secret"
  | "body_not_raw"
  | "missing_body";

export type OrderWebhookHmacResult =
  | { ok: true; statusCode: 200; timestamp: number }
  | { ok: false; statusCode: 401; reason: OrderWebhookHmacFailureReason };

export type OrderWebhookHmacInput = {
  headers: Record<string, string | string[] | undefined>;
  rawBody: string | null;
  bodyNotRaw?: boolean;
  secret: string;
  nowSec?: number;
  maxSkewSec?: number;
};

function headerValue(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower) {
      const value = headers[key];
      if (Array.isArray(value)) {
        return value[0];
      }
      return value;
    }
  }
  return undefined;
}

function timingSafeEqualHex(a: string, b: string): boolean {
  const left = Buffer.from(a.toLowerCase(), "utf8");
  const right = Buffer.from(b.toLowerCase(), "utf8");
  if (left.length !== right.length || left.length === 0) {
    return false;
  }
  return timingSafeEqual(left, right);
}

export function expectedOrderWebhookSignature(
  secret: string,
  timestampSec: number,
  rawBody: string,
): string {
  const message = `${timestampSec}.${rawBody}`;
  return createHmac("sha256", secret).update(message, "utf8").digest("hex");
}

/**
 * Fail-closed verification for TG-01:
 * missing_headers → body → timestamp → missing_secret → signature.
 */
export function verifyOrderWebhookHmac(
  input: OrderWebhookHmacInput,
): OrderWebhookHmacResult {
  const now = input.nowSec ?? Math.floor(Date.now() / 1000);
  const maxSkew = input.maxSkewSec ?? ORDER_WEBHOOK_HMAC_MAX_SKEW_SEC;

  const tsRaw = headerValue(input.headers, "x-timestamp");
  const sigRaw = headerValue(input.headers, "x-signature");
  const hasTimestamp = tsRaw != null && String(tsRaw).trim() !== "";
  const hasSignature = sigRaw != null && String(sigRaw).trim() !== "";

  if (!hasTimestamp || !hasSignature) {
    return { ok: false, statusCode: 401, reason: "missing_headers" };
  }

  if (input.bodyNotRaw === true) {
    return { ok: false, statusCode: 401, reason: "body_not_raw" };
  }

  if (input.rawBody == null) {
    return { ok: false, statusCode: 401, reason: "missing_body" };
  }

  const timestamp = Number(tsRaw);
  if (!Number.isFinite(timestamp) || Math.abs(now - timestamp) > maxSkew) {
    return { ok: false, statusCode: 401, reason: "timestamp" };
  }

  const secret = String(input.secret || "");
  if (!secret || secret === ORDER_WEBHOOK_HMAC_PLACEHOLDER) {
    return { ok: false, statusCode: 401, reason: "missing_secret" };
  }

  const provided = String(sigRaw).trim().toLowerCase();
  const expected = expectedOrderWebhookSignature(
    secret,
    timestamp,
    input.rawBody,
  ).toLowerCase();

  if (!provided || !timingSafeEqualHex(expected, provided)) {
    return { ok: false, statusCode: 401, reason: "signature" };
  }

  return { ok: true, statusCode: 200, timestamp };
}
