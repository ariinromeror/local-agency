import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeEnv } from "./fake-supabase.js";
import { parseRegisterPayment, registerPayment } from "./payments.js";

const PLAN = "b0000000-0000-4000-8000-000000000030";
const PAYMENT_UUID = "5b1c1a52-3c0a-4f3e-9d57-1f2d0a9c7e11";
const TENANT = "11111111-1111-4111-8111-111111111111";
const OPERATOR = "33333333-3333-4333-8333-333333333333";
const NOW = Date.parse("2026-11-06T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const at = (offsetMs: number) => new Date(NOW + offsetMs).toISOString();

afterEach(() => vi.unstubAllGlobals());

describe("parseRegisterPayment: paid_at (V-06)", () => {
  it("rejects a paid_at 10 days in the future", () => {
    expect(() =>
      parseRegisterPayment({ plan_id: PLAN, paid_at: at(10 * DAY) }, NOW),
    ).toThrow("invalid_paid_at");
  });

  it("rejects just over the 2-day margin and accepts exactly 2 days", () => {
    expect(() =>
      parseRegisterPayment(
        { plan_id: PLAN, paid_at: at(2 * DAY + 60_000) },
        NOW,
      ),
    ).toThrow("invalid_paid_at");
    expect(
      parseRegisterPayment({ plan_id: PLAN, paid_at: at(2 * DAY) }, NOW)
        .paid_at,
    ).toBe(at(2 * DAY));
  });

  it("accepts a past date and normalizes it to ISO", () => {
    const out = parseRegisterPayment(
      { plan_id: PLAN, paid_at: "2026-10-01T08:00:00-05:00" },
      NOW,
    );
    expect(out.paid_at).toBe("2026-10-01T13:00:00.000Z");
  });

  it("rejects an unparseable paid_at", () => {
    expect(() =>
      parseRegisterPayment({ plan_id: PLAN, paid_at: "mañana" }, NOW),
    ).toThrow("invalid_paid_at");
  });
});

describe("parseRegisterPayment: idempotency_key (V-06)", () => {
  it("accepts a UUID key and returns it", () => {
    expect(
      parseRegisterPayment(
        { plan_id: PLAN, idempotency_key: PAYMENT_UUID },
        NOW,
      ),
    ).toEqual({ plan_id: PLAN, idempotency_key: PAYMENT_UUID });
  });

  it.each(["abc", "", "not-a-uuid-at-all", 123, {}])(
    "rejects a key that is not a UUID: %j",
    (key) => {
      expect(() =>
        parseRegisterPayment({ plan_id: PLAN, idempotency_key: key }, NOW),
      ).toThrow("invalid_idempotency_key");
    },
  );

  it("leaves the key out when it is not sent", () => {
    expect(
      "idempotency_key" in parseRegisterPayment({ plan_id: PLAN }, NOW),
    ).toBe(false);
  });
});

describe("parseRegisterPayment: other fields keep their rules", () => {
  it("requires a UUID plan_id", () => {
    expect(() => parseRegisterPayment({ plan_id: "x" }, NOW)).toThrow(
      "invalid_plan_id",
    );
    expect(() => parseRegisterPayment(null, NOW)).toThrow("invalid_body");
  });

  it("rejects a reference that looks like an account number", () => {
    expect(() =>
      parseRegisterPayment(
        { plan_id: PLAN, reference: "cuenta 1234567890123" },
        NOW,
      ),
    ).toThrow("reference_looks_like_account");
    expect(() =>
      parseRegisterPayment({ plan_id: PLAN, reference: "IBAN ES91 2100" }, NOW),
    ).toThrow("reference_looks_like_account");
  });

  it("trims the reference, caps it at 200 chars and maps blank to null", () => {
    expect(
      parseRegisterPayment({ plan_id: PLAN, reference: "  memo  " }, NOW)
        .reference,
    ).toBe("memo");
    expect(
      parseRegisterPayment({ plan_id: PLAN, reference: "x".repeat(300) }, NOW)
        .reference,
    ).toHaveLength(200);
    expect(
      parseRegisterPayment({ plan_id: PLAN, reference: "   " }, NOW).reference,
    ).toBeNull();
  });
});

describe("registerPayment passes the key to the database function (V-06)", () => {
  const env = { ...fakeEnv, AGENCY_OPERATOR_USER_ID: OPERATOR };

  function stubRpc(status = 200, body: unknown = { id: "p1" }) {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
        return new Response(
          typeof body === "string" ? body : JSON.stringify(body),
          { status },
        );
      }),
    );
    return calls;
  }

  it("sends p_idempotency_key when the input has one", async () => {
    const calls = stubRpc();
    await registerPayment(env, TENANT, {
      plan_id: PLAN,
      idempotency_key: PAYMENT_UUID,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain("/rest/v1/rpc/register_tenant_payment");
    expect(calls[0]!.body).toMatchObject({
      p_tenant_id: TENANT,
      p_plan_id: PLAN,
      p_recorded_by: OPERATOR,
      p_idempotency_key: PAYMENT_UUID,
    });
  });

  it("sends p_idempotency_key null when there is none", async () => {
    const calls = stubRpc();
    await registerPayment(env, TENANT, { plan_id: PLAN });
    expect(calls[0]!.body["p_idempotency_key"]).toBeNull();
  });

  it("surfaces a database error", async () => {
    stubRpc(400, "register_tenant_payment: paid_at in the future");
    await expect(
      registerPayment(env, TENANT, { plan_id: PLAN }),
    ).rejects.toThrow(/paid_at in the future/);
  });
});
