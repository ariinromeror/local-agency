import type { Light } from "./alta-lights.js";
import type { AgencyApiEnv } from "./env.js";
import { supabaseFetch } from "./supabase.js";
import type { TenantListRow } from "./tenants.js";

/**
 * The «Catálogo» light of the alta, read from the database: the business has at least one active
 * product with a photo (`image_url` is the cover, kept in sync by B2). A failed read is a warning:
 * it must never turn into «Listo», and it must not break the rest of the review.
 */
export async function readCatalogLight(
  env: AgencyApiEnv,
  tenant: Pick<TenantListRow, "id">,
): Promise<Light> {
  try {
    const res = await supabaseFetch(
      env,
      `/rest/v1/catalog_items?tenant_id=eq.${encodeURIComponent(tenant.id)}&active=eq.true&image_url=not.is.null&image_url=neq.&select=id&limit=1`,
      { method: "GET" },
    );
    if (!res.ok) return { status: "warn", reason: "unavailable" };
    const rows = (await res.json()) as unknown[];
    return rows.length > 0
      ? { status: "ok" }
      : { status: "missing", reason: "no_products" };
  } catch {
    return { status: "warn", reason: "unavailable" };
  }
}
