import {
  dayDiff,
  isDay,
  localDayBounds,
} from "@local-saas-engine/core/local-day";
import { requireTimezone, type OwnerContext } from "./auth.js";
import type { OwnerApiEnv } from "./env.js";
import { ApiError } from "./http.js";
import { callRpc } from "./supabase.js";

type SalesDay = { day: string; count: number; totalMinor: number };
export type SalesResult = {
  from: string;
  to: string;
  count: number;
  totalMinor: number;
  days: SalesDay[];
};

/** Most days a range may span, counting both ends. */
const MAX_RANGE_DAYS = 366;

/** Reads `?from=&to=` (local days of the business): both valid, in order, at most 366 days. */
export function parseSalesRange(params: URLSearchParams): {
  from: string;
  to: string;
} {
  const from = params.get("from");
  const to = params.get("to");
  if (from === null || to === null || !isDay(from) || !isDay(to)) {
    throw new ApiError("invalid_range", 400);
  }
  const diff = dayDiff(from, to);
  if (diff < 0 || diff > MAX_RANGE_DAYS - 1) {
    throw new ApiError("invalid_range", 400);
  }
  return { from, to };
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function int(v: unknown, field: string): number {
  if (typeof v !== "number" || !Number.isInteger(v)) {
    throw new Error(`sales: bad ${field}`);
  }
  return v;
}

function toDay(raw: unknown): SalesDay {
  const row = asRecord(raw);
  if (!row || typeof row["day"] !== "string" || !isDay(row["day"])) {
    throw new Error("sales: bad day");
  }
  return {
    day: row["day"],
    count: int(row["count"], "count"),
    totalMinor: int(row["total_minor"], "total_minor"),
  };
}

/** The business's sales between two local days (both included), from `owner_sales`. */
export async function getSales(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  range: { from: string; to: string },
  fetchImpl: typeof fetch,
): Promise<SalesResult> {
  const tz = requireTimezone(ctx);
  const out = asRecord(
    await callRpc(fetchImpl, env, "owner_sales", {
      p_tenant: ctx.tenantId,
      p_from: localDayBounds(range.from, tz).from,
      p_to: localDayBounds(range.to, tz).to,
      p_tz: tz,
    }),
  );
  const days = out?.["days"];
  if (!out || !Array.isArray(days)) throw new Error("sales: bad answer");
  return {
    from: range.from,
    to: range.to,
    count: int(out["count"], "count"),
    totalMinor: int(out["total_minor"], "total_minor"),
    days: days.map(toDay),
  };
}
