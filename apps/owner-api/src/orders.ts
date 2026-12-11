import { isDay, localDayBounds } from "@local-saas-engine/core/local-day";
import { requireTimezone, type OwnerContext } from "./auth.js";
import type { OwnerApiEnv } from "./env.js";
import { ApiError } from "./http.js";
import { supabaseFetch } from "./supabase.js";

type OwnerOrderLine = {
  sku: string;
  name: string;
  qty: number;
  options: Record<string, string>;
  unitPriceMinor: number;
};

type OwnerOrder = {
  code: string;
  status: "new" | "confirmed";
  createdAt: string;
  confirmedAt: string | null;
  buyerName: string;
  buyerPhone: string;
  fulfillment: "pickup" | "delivery";
  deliveryAddress: string | null;
  totalMinor: number;
  lines: OwnerOrderLine[];
};

export type ConfirmResult = {
  status: "confirmed" | "already_confirmed" | "short";
  /** `option` (the size) only for a product with an amount per size; `stock` is then that size's. */
  short: {
    sku: string;
    name: string;
    qty: number;
    stock: number;
    option?: string;
  }[];
};

/** Orders the panel shows at once. One more is asked for, only to know if there are more. */
const LIST_LIMIT = 50;
const SEARCH_MAX_CHARS = 40;

export type OrderFilters = {
  status: "new" | "confirmed" | "all";
  /** A local day `YYYY-MM-DD` of the business (created_at), or null for every day. */
  day: string | null;
  q: string | null;
  sort: "newest" | "oldest";
};

export type OrdersPage = { orders: OwnerOrder[]; more: boolean };

/**
 * The search text, safe to put inside the `or=(...)` filter: no commas, parentheses, wildcards,
 * quotes, backslashes or control characters. At most 40 characters; empty → null. Accents stay.
 */
export function cleanSearch(raw: string | null): string | null {
  if (raw === null) return null;
  const cleaned = raw.replace(/[,()*%_\\"\p{Cc}]/gu, "").trim();
  const cut = Array.from(cleaned).slice(0, SEARCH_MAX_CHARS).join("").trim();
  return cut === "" ? null : cut;
}

/** Reads and validates the `GET /orders` query string. */
export function parseOrderFilters(params: URLSearchParams): OrderFilters {
  const status = params.get("status");
  if (status !== "new" && status !== "confirmed" && status !== "all") {
    throw new ApiError("invalid_status", 400);
  }
  const day = params.get("day");
  if (day !== null && !isDay(day)) throw new ApiError("invalid_day", 400);
  const sort = params.get("sort") ?? "newest";
  if (sort !== "newest" && sort !== "oldest") {
    throw new ApiError("invalid_sort", 400);
  }
  return { status, day, q: cleanSearch(params.get("q")), sort };
}

const SELECT =
  "order_code,status,created_at,confirmed_at,buyer_name,customer_wa_id," +
  "fulfillment_method,delivery_address,subtotal_minor," +
  "order_items(sku,name,qty,options,unit_price_minor)";

function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function text(v: unknown, field: string): string {
  if (typeof v !== "string") throw new Error(`orders: bad ${field}`);
  return v;
}

function int(v: unknown, field: string): number {
  if (typeof v !== "number" || !Number.isInteger(v)) {
    throw new Error(`orders: bad ${field}`);
  }
  return v;
}

function optionsMap(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(asRecord(v) ?? {})) {
    if (typeof val === "string") out[k] = val;
  }
  return out;
}

function toLine(raw: unknown): OwnerOrderLine {
  const row = asRecord(raw);
  if (!row) throw new Error("orders: bad line");
  const sku = text(row["sku"], "sku");
  const name = row["name"];
  return {
    sku,
    name: typeof name === "string" && name.trim() !== "" ? name : sku,
    qty: int(row["qty"], "qty"),
    options: optionsMap(row["options"]),
    unitPriceMinor: int(row["unit_price_minor"], "unit_price_minor"),
  };
}

function toOrder(raw: unknown): OwnerOrder {
  const row = asRecord(raw);
  if (!row) throw new Error("orders: bad row");
  const fulfillment = row["fulfillment_method"];
  if (fulfillment !== "pickup" && fulfillment !== "delivery") {
    throw new Error("orders: bad fulfillment_method");
  }
  const items = row["order_items"];
  if (!Array.isArray(items)) throw new Error("orders: bad order_items");
  const address = row["delivery_address"];
  const confirmedAt = row["confirmed_at"];
  return {
    code: text(row["order_code"], "order_code"),
    status: row["status"] === "recibido" ? "new" : "confirmed",
    createdAt: text(row["created_at"], "created_at"),
    confirmedAt: typeof confirmedAt === "string" ? confirmedAt : null,
    buyerName: text(row["buyer_name"], "buyer_name"),
    buyerPhone: text(row["customer_wa_id"], "customer_wa_id"),
    fulfillment,
    deliveryAddress: typeof address === "string" ? address : null,
    totalMinor: int(row["subtotal_minor"], "subtotal_minor"),
    lines: items.map(toLine),
  };
}

/**
 * The owner's orders for the filters, 50 at most (`more` says there were others). `new` is
 * `recibido`, `confirmed` is any other state. A `day` is the business's local day, from the
 * business timezone.
 */
export async function listOrders(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  filters: OrderFilters,
  fetchImpl: typeof fetch,
): Promise<OrdersPage> {
  const query = new URLSearchParams({
    select: SELECT,
    tenant_id: `eq.${ctx.tenantId}`,
  });
  if (filters.status !== "all") {
    query.set(
      "status",
      filters.status === "new" ? "eq.recibido" : "neq.recibido",
    );
  }
  if (filters.day !== null) {
    const { from, to } = localDayBounds(filters.day, requireTimezone(ctx));
    query.append("created_at", `gte.${from}`);
    query.append("created_at", `lt.${to}`);
  }
  if (filters.q !== null) {
    query.set(
      "or",
      `(buyer_name.ilike."*${filters.q}*",order_code.ilike."*${filters.q}*")`,
    );
  }
  query.set(
    "order",
    filters.sort === "newest" ? "created_at.desc" : "created_at.asc",
  );
  query.set("limit", String(LIST_LIMIT + 1));
  const res = await supabaseFetch(fetchImpl, env, `/rest/v1/orders?${query}`);
  if (!res.ok) {
    console.error("[owner-api]", `orders_list_status_${res.status}`);
    throw new ApiError("service_unavailable", 503);
  }
  const rows: unknown = await res.json();
  if (!Array.isArray(rows)) throw new Error("orders: not a list");
  return {
    orders: rows.slice(0, LIST_LIMIT).map(toOrder),
    more: rows.length > LIST_LIMIT,
  };
}

function toShort(raw: unknown): ConfirmResult["short"][number] {
  const row = asRecord(raw);
  if (!row) throw new Error("confirm_order: bad short line");
  return {
    sku: text(row["sku"], "sku"),
    name: text(row["name"], "name"),
    qty: int(row["qty"], "qty"),
    stock: int(row["stock"], "stock"),
    ...(typeof row["option"] === "string" ? { option: row["option"] } : {}),
  };
}

/** Why an RPC failed, from the PostgREST error body. Nothing of the body is ever logged. */
async function rpcFailure(res: Response): Promise<ApiError> {
  const err = asRecord(await res.json().catch(() => null));
  const message = typeof err?.["message"] === "string" ? err["message"] : "";
  if (message.includes("tenant not enabled")) {
    return new ApiError("tenant_read_only", 403);
  }
  const deadlock = err?.["code"] === "40P01";
  console.error(
    "[owner-api]",
    deadlock
      ? "rpc_confirm_order_deadlock"
      : `rpc_confirm_order_status_${res.status}`,
  );
  return new ApiError("service_unavailable", 503);
}

/** Confirms one order of the owner's business, discounting stock (see `confirm_order`). */
export async function confirmOrder(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  code: string,
  force: boolean,
  fetchImpl: typeof fetch,
): Promise<ConfirmResult> {
  if (ctx.readOnly) throw new ApiError("tenant_read_only", 403);
  const res = await supabaseFetch(
    fetchImpl,
    env,
    "/rest/v1/rpc/confirm_order",
    {
      method: "POST",
      body: JSON.stringify({
        p_tenant: ctx.tenantId,
        p_order_code: code,
        p_force: force,
      }),
    },
  );
  if (!res.ok) throw await rpcFailure(res);
  const out = asRecord(await res.json());
  const status = out?.["status"];
  if (status === "not_found") throw new ApiError("order_not_found", 404);
  if (
    status !== "confirmed" &&
    status !== "already_confirmed" &&
    status !== "short"
  ) {
    throw new Error("confirm_order: unexpected answer");
  }
  const short = out?.["short"];
  if (!Array.isArray(short)) throw new Error("confirm_order: bad short");
  return { status, short: short.map(toShort) };
}
