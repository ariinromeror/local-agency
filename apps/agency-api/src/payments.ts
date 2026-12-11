import type { AgencyApiEnv } from "./env.js";
import { assertOperatorUserId } from "./env.js";
import { supabaseFetch } from "./supabase.js";
import { badRequest } from "./http-errors.js";

export type PaymentRow = {
  id: string;
  tenant_id: string;
  paid_at: string;
  plan_id: string;
  days_added: number;
  paid_until_before: string | null;
  paid_until_after: string;
  reference: string | null;
  created_at: string;
  plan_name?: string | undefined;
};

export type RegisterPaymentInput = {
  plan_id: string;
  paid_at?: string | undefined;
  reference?: string | null | undefined;
  /** UUID the CRM generates per payment form; a repeated key never adds days twice. */
  idempotency_key?: string | undefined;
};

/** A payment can be dated at most this far ahead (clock skew, time zones). */
const MAX_PAID_AT_FUTURE_MS = 2 * 24 * 60 * 60 * 1000;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function parseRegisterPayment(
  body: unknown,
  now: number = Date.now(),
): RegisterPaymentInput {
  if (!body || typeof body !== "object") throw badRequest("invalid_body");
  const b = body as Record<string, unknown>;
  const plan_id = typeof b.plan_id === "string" ? b.plan_id.trim() : "";
  if (!UUID_RE.test(plan_id)) throw badRequest("invalid_plan_id");
  let paid_at: string | undefined;
  if (typeof b.paid_at === "string" && b.paid_at.trim() !== "") {
    const ms = Date.parse(b.paid_at);
    if (Number.isNaN(ms) || ms > now + MAX_PAID_AT_FUTURE_MS) {
      throw badRequest("invalid_paid_at");
    }
    paid_at = new Date(ms).toISOString();
  }
  let reference: string | null | undefined;
  if (b.reference === null) reference = null;
  if (typeof b.reference === "string") {
    const r = b.reference.trim();
    // Reject obvious account-like strings (digits-heavy long tokens).
    if (/\d{10,}/.test(r) || /IBAN/i.test(r)) {
      throw badRequest("reference_looks_like_account");
    }
    reference = r === "" ? null : r.slice(0, 200);
  }
  let idempotency_key: string | undefined;
  if (b.idempotency_key !== undefined && b.idempotency_key !== null) {
    const k =
      typeof b.idempotency_key === "string" ? b.idempotency_key.trim() : "";
    if (!UUID_RE.test(k)) throw badRequest("invalid_idempotency_key");
    idempotency_key = k;
  }
  const out: RegisterPaymentInput = { plan_id };
  if (paid_at !== undefined) out.paid_at = paid_at;
  if (reference !== undefined) out.reference = reference;
  if (idempotency_key !== undefined) out.idempotency_key = idempotency_key;
  return out;
}

export async function listPayments(
  env: AgencyApiEnv,
  tenantId: string,
): Promise<PaymentRow[]> {
  const qs =
    `tenant_id=eq.${encodeURIComponent(tenantId)}` +
    `&select=id,tenant_id,paid_at,plan_id,days_added,paid_until_before,paid_until_after,reference,created_at` +
    `&order=paid_at.desc`;
  const res = await supabaseFetch(env, `/rest/v1/payments?${qs}`, {
    method: "GET",
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(
      `payments list failed (${res.status}): ${detail.slice(0, 200)}`,
    );
  }
  const rows = (await res.json()) as PaymentRow[];
  const plansRes = await supabaseFetch(
    env,
    "/rest/v1/subscription_plans?select=id,name",
    { method: "GET" },
  );
  const plans = plansRes.ok
    ? ((await plansRes.json()) as { id: string; name: string }[])
    : [];
  const byId = new Map(plans.map((p) => [p.id, p.name]));
  return rows.map((r) => {
    const planName = byId.get(r.plan_id);
    return planName ? { ...r, plan_name: planName } : { ...r };
  });
}

export async function registerPayment(
  env: AgencyApiEnv,
  tenantId: string,
  input: RegisterPaymentInput,
): Promise<PaymentRow> {
  const recordedBy = assertOperatorUserId(env);
  const paidAt = input.paid_at ?? new Date().toISOString();
  const res = await supabaseFetch(env, "/rest/v1/rpc/register_tenant_payment", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      p_tenant_id: tenantId,
      p_plan_id: input.plan_id,
      p_paid_at: paidAt,
      p_reference: input.reference ?? null,
      p_recorded_by: recordedBy,
      p_idempotency_key: input.idempotency_key ?? null,
    }),
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(
      `register_tenant_payment failed (${res.status}): ${detail.slice(0, 240)}`,
    );
  }
  const row = (await res.json()) as PaymentRow;
  return row;
}
