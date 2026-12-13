import { dayInZone } from "@local-saas-engine/core/local-day";
import type { AgencyApiEnv } from "./env.js";
import { notFound } from "./http-errors.js";
import { supabaseFetch } from "./supabase.js";

/**
 * Ficha de solo lectura de un restaurante para el CRM. Las cifras salen SIEMPRE de la función SQL
 * `kitchen_period_summary` (D8), la misma que usan «Hoy» y «Resumen» del panel: aquí no se suma ni
 * se resta nada.
 */

export type RestaurantCard = {
  soldMinor: number;
  earnedMinor: number;
  reservations: number;
  /** Moneda del negocio (la de su país), para escribir los importes. */
  currency: string;
  /** Última entrada del dueño al panel (ISO) o null si nunca entró. */
  lastSeenAt: string | null;
};

type TenantRow = {
  branding?: { template_id?: unknown } | null;
  countries?: { timezone?: unknown; currency?: unknown } | null;
};

async function failed(what: string, res: Response): Promise<never> {
  const detail = await res.text().catch(() => "");
  throw new Error(`${what} failed (${res.status}): ${detail.slice(0, 200)}`);
}

function int(raw: Record<string, unknown>, key: string): number {
  const v = raw[key];
  if (typeof v !== "number" || !Number.isSafeInteger(v)) {
    throw new Error(`kitchen_period_summary: bad ${key}`);
  }
  return v;
}

/** `2026-12-13` → `{ from: "2026-12-01", to: "2026-12-31" }`. */
function monthBounds(day: string): { from: string; to: string } {
  const [y, m] = day.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, "0");
  return {
    from: `${y}-${mm}-01`,
    to: `${y}-${mm}-${String(last).padStart(2, "0")}`,
  };
}

export async function getRestaurantCard(
  env: AgencyApiEnv,
  tenantId: string,
  now: number = Date.now(),
): Promise<RestaurantCard> {
  const tRes = await supabaseFetch(
    env,
    `/rest/v1/tenants?id=eq.${tenantId}&select=id,branding,countries(timezone,currency)`,
  );
  if (!tRes.ok) return failed("tenants lookup", tRes);
  const rows = (await tRes.json()) as TenantRow[];
  const tenant = rows[0];
  if (!tenant) throw notFound("tenant_not_found");
  if (tenant.branding?.template_id !== "restaurante") {
    throw notFound("not_a_restaurant");
  }
  const zone = tenant.countries?.timezone;
  if (typeof zone !== "string" || zone === "") {
    throw new Error("restaurant card: tenant has no timezone");
  }

  const currency = tenant.countries?.currency;
  if (typeof currency !== "string" || currency === "") {
    throw new Error("restaurant card: tenant has no currency");
  }

  const { from, to } = monthBounds(dayInZone(now, zone));
  const sRes = await supabaseFetch(env, "/rest/v1/rpc/kitchen_period_summary", {
    method: "POST",
    body: JSON.stringify({ p_tenant: tenantId, p_from: from, p_to: to }),
  });
  if (!sRes.ok) return failed("kitchen_period_summary", sRes);
  const summary = (await sRes.json()) as Record<string, unknown>;

  const lRes = await supabaseFetch(
    env,
    `/rest/v1/tenant_members?tenant_id=eq.${tenantId}&last_seen_at=not.is.null&select=last_seen_at&order=last_seen_at.desc&limit=1`,
  );
  if (!lRes.ok) return failed("tenant_members last_seen_at", lRes);
  const seen = ((await lRes.json()) as { last_seen_at?: unknown }[])[0]
    ?.last_seen_at;

  return {
    soldMinor: int(summary, "soldMinor"),
    earnedMinor: int(summary, "earnedMinor"),
    reservations: int(summary, "reservations"),
    currency,
    lastSeenAt: typeof seen === "string" ? seen : null,
  };
}
