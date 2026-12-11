import { isPlatformProject } from "@local-saas-engine/core/platform-projects";
import type { OwnerContext } from "./auth.js";
import type { OwnerApiEnv } from "./env.js";
import { ApiError } from "./http.js";
import { supabaseFetch } from "./supabase.js";

/** Mismas reglas que agency-api (`PROJECT_RE`): el workflow las vuelve a comprobar. */
const PROJECT_RE = /^[a-z0-9][a-z0-9-]{0,56}[a-z0-9]$/;

/**
 * `https://<proyecto>.pages.dev` o `https://<proyecto>.mimbri.com` (con o sin barra final) →
 * el proyecto y la dirección sin barra; cualquier otra dirección → null.
 */
export function parseStoreUrl(
  siteUrl: string | null,
): { project: string; url: string } | null {
  const m = siteUrl?.match(/^https:\/\/([^/.]+)\.(pages\.dev|mimbri\.com)\/?$/);
  const project = m?.[1];
  const domain = m?.[2];
  if (!project || !domain || !PROJECT_RE.test(project)) return null;
  if (isPlatformProject(project)) return null;
  return { project, url: `https://${project}.${domain}` };
}

/** `https://<proyecto>.pages.dev` o `.mimbri.com` → `<proyecto>`; cualquier otra dirección → null. */
export function projectFromSiteUrl(siteUrl: string | null): string | null {
  return parseStoreUrl(siteUrl)?.project ?? null;
}

/**
 * Dirección pública de la tienda del negocio de la sesión (`tenant_integrations`, `kind = site`):
 * la guardada (`https://<proyecto>.mimbri.com` o `.pages.dev`) sin barra final, o null si no hay
 * una válida. Supabase falla → 503.
 */
export async function fetchStoreUrl(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  fetchImpl: typeof fetch,
): Promise<string | null> {
  const res = await supabaseFetch(
    fetchImpl,
    env,
    `/rest/v1/tenant_integrations?tenant_id=eq.${ctx.tenantId}&kind=eq.site&select=kind,external_id`,
  );
  if (!res.ok) {
    console.error("[owner-api]", `store_url_status_${res.status}`);
    throw new ApiError("service_unavailable", 503);
  }
  const body: unknown = await res.json().catch(() => null);
  if (!Array.isArray(body)) throw new ApiError("service_unavailable", 503);
  for (const row of body) {
    if (row === null || typeof row !== "object") continue;
    const r = row as Record<string, unknown>;
    if (r["kind"] !== "site" || typeof r["external_id"] !== "string") continue;
    const store = parseStoreUrl(r["external_id"]);
    if (store) return store.url;
  }
  return null;
}
