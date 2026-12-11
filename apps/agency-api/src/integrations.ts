import type { AgencyApiEnv } from "./env.js";
import { badRequest, notFound } from "./http-errors.js";
import { supabaseFetch } from "./supabase.js";

/**
 * Per-business settings that live in `tenant_integrations` (ADR 021, audit AR-04/V-05/DB-06):
 * the public site and the operations Telegram chat. The database enforces
 * that no two businesses share a value (`unique (kind, external_id)`).
 */
type IntegrationKind = "site" | "telegram";

export type Integrations = {
  site_url: string | null;
  telegram_ops_chat_id: string | null;
};

/**
 * The web of a store spelled the way a browser sends it in the `Origin` header (https, lowercase
 * domain, no trailing slash): order-worker finds the store by comparing against it. Anything that
 * could never equal an Origin — a path, a query, a fragment, user info, another scheme — is
 * refused (null) instead of being saved and leaving the store mute.
 */
export function siteOriginFromInput(raw: string): string | null {
  const text = raw.trim();
  if (/[?#]/.test(text)) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.pathname !== "/") return null;
  if (url.username !== "" || url.password !== "") return null;
  return url.origin;
}

const IN_USE_CODE: Record<IntegrationKind, string> = {
  site: "invalid_site_url_in_use",
  telegram: "invalid_telegram_chat_id_in_use",
};

const UNIQUE_VIOLATION = "23505";
const FOREIGN_KEY_VIOLATION = "23503";

/**
 * Create, change or (with `null`) remove one integration of a tenant, atomically.
 * A value already used by ANOTHER business becomes `invalid_<field>_in_use` (400);
 * an unknown tenant becomes `tenant_not_found` (404); anything else is a generic failure.
 */
async function setIntegration(
  env: AgencyApiEnv,
  tenantId: string,
  kind: IntegrationKind,
  value: string | null,
): Promise<void> {
  const res = await supabaseFetch(env, "/rest/v1/rpc/set_tenant_integration", {
    method: "POST",
    body: JSON.stringify({
      p_tenant_id: tenantId,
      p_kind: kind,
      p_external_id: value,
    }),
  });
  if (res.ok) return;

  const detail = await res.text();
  let code: unknown;
  try {
    code = (JSON.parse(detail) as { code?: unknown }).code;
  } catch {
    code = undefined;
  }
  if (code === UNIQUE_VIOLATION) throw badRequest(IN_USE_CODE[kind]);
  if (code === FOREIGN_KEY_VIOLATION) throw notFound("tenant_not_found");
  throw new Error(
    `set_tenant_integration failed (${res.status}): ${detail.slice(0, 200)}`,
  );
}

/** Applies every defined field; `undefined` leaves a field alone, `null` or "" clears it. */
export async function setIntegrations(
  env: AgencyApiEnv,
  tenantId: string,
  values: {
    site_url?: string | null | undefined;
    telegram_ops_chat_id?: string | null | undefined;
  },
): Promise<void> {
  const entries: [IntegrationKind, string | null | undefined][] = [
    ["site", values.site_url],
    ["telegram", values.telegram_ops_chat_id],
  ];
  for (const [kind, value] of entries) {
    if (value === undefined) continue;
    await setIntegration(env, tenantId, kind, value === "" ? null : value);
  }
}

const EMPTY: Integrations = {
  site_url: null,
  telegram_ops_chat_id: null,
};

function text(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
}

/** From the rows embedded by PostgREST (`tenant_integrations(kind,external_id)`). */
export function integrationsFromRows(
  rows: { kind: string; external_id: string }[] | null | undefined,
): Integrations {
  const out = { ...EMPTY };
  for (const r of rows ?? []) {
    if (r.kind === "site") out.site_url = text(r.external_id);
    else if (r.kind === "telegram")
      out.telegram_ops_chat_id = text(r.external_id);
  }
  return out;
}

/** From the `{ kind: external_id }` object returned by `tenants_with_entitlements()`. */
export function integrationsFromObject(
  obj: Record<string, unknown> | null | undefined,
): Integrations {
  return {
    site_url: text(obj?.site),
    telegram_ops_chat_id: text(obj?.telegram),
  };
}
