import type { AgencyApiEnv } from "./env.js";
import { supabaseFetch } from "./supabase.js";

/**
 * Changes only the given top-level keys of tenants.branding, atomically in the database
 * (tenant_branding_merge). Never read-modify-write the whole jsonb from here: two writers
 * would overwrite each other (audit V-10).
 *
 * @param patch  keys to add or replace
 * @param remove keys to delete
 * @returns the resulting branding
 */
export async function mergeBranding(
  env: AgencyApiEnv,
  tenantId: string,
  patch: Record<string, unknown>,
  remove: string[] = [],
): Promise<Record<string, unknown>> {
  const res = await supabaseFetch(env, "/rest/v1/rpc/tenant_branding_merge", {
    method: "POST",
    body: JSON.stringify({
      p_tenant_id: tenantId,
      p_patch: patch,
      p_remove: remove,
    }),
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(
      `tenant_branding_merge failed (${res.status}): ${detail.slice(0, 200)}`,
    );
  }
  return (await res.json()) as Record<string, unknown>;
}
