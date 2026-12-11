import type { AgencyApiEnv } from "./env.js";
import { ApiError, badRequest, conflict } from "./http-errors.js";
import { startPublish } from "./publish.js";
import type { PublishViewDto } from "./publish-state.js";
import { patchTenant } from "./tenants.js";

/** Igual que `RESERVED_LABELS` de `ops/lib/custom-domain.mjs` (una prueba lo vigila). */
export const RESERVED_STORE_LABELS: ReadonlySet<string> = new Set([
  "www",
  "mail",
  "smtp",
  "imap",
  "pop",
  "ftp",
  "api",
  "crm",
  "panel",
  "admin",
  "app",
  "mx",
  "ns1",
  "ns2",
  "send",
  "rsend",
  "autodiscover",
  "webmail",
]);

const LABEL_RE = /^[a-z0-9][a-z0-9-]{0,56}[a-z0-9]$/;

export function parseDomainRequest(raw: unknown): { label: string } {
  const value =
    raw && typeof raw === "object" ? (raw as { label?: unknown }).label : null;
  if (typeof value !== "string") throw badRequest("invalid_domain_label");
  const label = value.trim().toLowerCase();
  if (!LABEL_RE.test(label)) throw badRequest("invalid_domain_label");
  if (RESERVED_STORE_LABELS.has(label))
    throw badRequest("reserved_domain_label");
  return { label };
}

export type StoreDomainResult = {
  site_url: string;
  publish: PublishViewDto | null;
  /** Código si publicar quedó bloqueado (la dirección sí queda guardada). */
  publish_error: string | null;
};

export type StoreDomainDeps = {
  patch?: typeof patchTenant;
  publish?: typeof startPublish;
};

/**
 * Guarda `https://<label>.mimbri.com` como dirección del negocio y lanza «Publicar»; el flujo
 * de publicación (`publish-store.yml`) crea el CNAME y el dominio de Pages.
 */
export async function setStoreDomain(
  env: AgencyApiEnv,
  tenantId: string,
  raw: unknown,
  deps: StoreDomainDeps = {},
): Promise<StoreDomainResult> {
  const { label } = parseDomainRequest(raw);
  const siteUrl = `https://${label}.mimbri.com`;
  try {
    await (deps.patch ?? patchTenant)(env, tenantId, { site_url: siteUrl });
  } catch (err) {
    if (err instanceof ApiError && err.code === "invalid_site_url_in_use") {
      throw conflict("domain_taken");
    }
    throw err;
  }
  try {
    const publish = await (deps.publish ?? startPublish)(env, tenantId);
    return { site_url: siteUrl, publish, publish_error: null };
  } catch (err) {
    if (err instanceof ApiError) {
      return { site_url: siteUrl, publish: null, publish_error: err.code };
    }
    throw err;
  }
}
