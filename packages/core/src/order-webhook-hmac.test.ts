import { describe, expect, it } from "vitest";
import {
  expectedOrderWebhookSignature,
  verifyOrderWebhookHmac,
} from "./order-webhook-hmac.js";

describe("order-webhook-hmac", () => {
  const secret = "test-secret-not-for-prod";
  const rawBody = '{"code":"PED-ABCDEF12"}';
  const ts = 1_700_000_000;

  it("accepts valid signature within skew", () => {
    const signature = expectedOrderWebhookSignature(secret, ts, rawBody);
    const result = verifyOrderWebhookHmac({
      headers: { "x-timestamp": String(ts), "x-signature": signature },
      rawBody,
      secret,
      nowSec: ts + 10,
    });
    expect(result.ok).toBe(true);
  });

  it("rejects skew > 300s", () => {
    const signature = expectedOrderWebhookSignature(secret, ts, rawBody);
    const result = verifyOrderWebhookHmac({
      headers: { "x-timestamp": String(ts), "x-signature": signature },
      rawBody,
      secret,
      nowSec: ts + 301,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.statusCode).toBe(401);
  });

  it("rejects bad signature", () => {
    const result = verifyOrderWebhookHmac({
      headers: { "x-timestamp": String(ts), "x-signature": "00".repeat(32) },
      rawBody,
      secret,
      nowSec: ts,
    });
    expect(result.ok).toBe(false);
  });

  it("rejects missing headers", () => {
    const result = verifyOrderWebhookHmac({
      headers: {},
      rawBody,
      secret,
      nowSec: ts,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe("missing_headers");
  });
});
