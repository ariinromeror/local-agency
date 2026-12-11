import type { OrderInput, OrderLine } from "./order.js";
import {
  supabaseConfig,
  supabaseHeaders,
  type SupabaseEnv,
} from "./supabase-rest.js";

export type OrderStoreErrorCode = "store_unavailable" | "tenant_disabled";

export class OrderStoreError extends Error {
  constructor(
    readonly code: OrderStoreErrorCode,
    message: string,
  ) {
    super(message);
  }
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Supabase config plus a valid tenant id (the store that owns the order); null if either is bad. */
function readConfig(env: SupabaseEnv, tenantId: string) {
  const base = supabaseConfig(env);
  if (!base || !UUID_RE.test(tenantId)) return null;
  return base;
}

/**
 * Saves the order in Supabase through the idempotent `create_order` function: header and
 * lines in one transaction; a repeated `(tenant, order code)` is reported as not inserted.
 * Fails closed: any problem throws OrderStoreError and the caller must not notify.
 */
export async function saveOrder(
  env: SupabaseEnv,
  tenantId: string,
  order: OrderInput,
  totalMinor: number,
  lines: OrderLine[],
  fetchImpl: typeof fetch = fetch,
): Promise<{ inserted: boolean }> {
  const cfg = readConfig(env, tenantId);
  if (!cfg) {
    throw new OrderStoreError(
      "store_unavailable",
      "order store not configured",
    );
  }
  const delivery = order.fulfillmentMethod === "delivery";
  const body = {
    p_tenant_id: tenantId,
    p_order_code: order.code,
    p_customer_wa_id: String(order.buyerPhone ?? "").replace(/\D/g, ""),
    p_buyer_name: String(order.buyerName ?? "").trim(),
    p_fulfillment_method: order.fulfillmentMethod,
    p_delivery_address: delivery
      ? String(order.deliveryAddress ?? "")
          .trim()
          .replace(/\s+/g, " ")
      : null,
    p_subtotal_minor: totalMinor,
    p_source: "web",
    p_items: lines.map((l) => ({
      sku: l.sku,
      ...(l.name ? { name: l.name } : {}),
      qty: l.qty,
      unit_price_minor: l.unitPriceMinor,
      options: l.options,
    })),
  };

  let res: Response;
  try {
    res = await fetchImpl(`${cfg.base}/rest/v1/rpc/create_order`, {
      method: "POST",
      headers: supabaseHeaders(cfg),
      body: JSON.stringify(body),
    });
  } catch {
    throw new OrderStoreError("store_unavailable", "order store unreachable");
  }

  const text = await res.text().catch(() => "");
  if (!res.ok) {
    if (/tenant not enabled/i.test(text)) {
      throw new OrderStoreError("tenant_disabled", "tenant not enabled");
    }
    // Deliberately not echoing the response body: it is not ours to log.
    throw new OrderStoreError(
      "store_unavailable",
      `create_order failed (${res.status})`,
    );
  }

  let result: unknown = null;
  try {
    result = JSON.parse(text);
  } catch {
    /* handled below */
  }
  if (result === "inserted") return { inserted: true };
  if (result === "duplicate") return { inserted: false };
  throw new OrderStoreError(
    "store_unavailable",
    "unexpected create_order response",
  );
}

/**
 * Best-effort entry in error_log (no personal data: order code and a reason only).
 * Never throws: recording a failure must not turn into another one.
 */
export async function logOrderEvent(
  env: SupabaseEnv,
  tenantId: string,
  action: string,
  detail: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const cfg = readConfig(env, tenantId);
  if (!cfg) return;
  try {
    await fetchImpl(`${cfg.base}/rest/v1/error_log`, {
      method: "POST",
      headers: supabaseHeaders(cfg, { prefer: "return=minimal" }),
      body: JSON.stringify({
        tenant_id: tenantId,
        actor: "order-worker",
        action,
        detail,
      }),
    });
  } catch {
    /* best-effort */
  }
}
