import type { AltaItem, AltaItemId } from "./alta-types.js";
import { projectNameFromSiteUrl } from "./github-publish.js";
import type { TenantListRow } from "./tenants.js";

export const SITE_LIVE_TIMEOUT_MS = 5_000;

export type Light = Omit<AltaItem, "id">;

/** A manual confirmation counts only for the web it was given for. */
function confirmedFor(
  branding: Record<string, unknown>,
  key: "alta_turnstile",
  field: "site_url",
  value: string,
): boolean {
  const mark = branding[key];
  return (
    typeof mark === "object" &&
    mark !== null &&
    (mark as Record<string, unknown>)[field] === value
  );
}

async function siteLive(
  siteUrl: string,
  fetchImpl: typeof fetch,
): Promise<Light> {
  try {
    const res = await fetchImpl(siteUrl, {
      signal: AbortSignal.timeout(SITE_LIVE_TIMEOUT_MS),
    });
    if (res.status < 400) return { status: "ok" };
    return {
      status: "warn",
      reason: "site_down",
      data: { http_status: res.status },
    };
  } catch {
    return { status: "warn", reason: "site_down" };
  }
}

/** The 6 lights of the alta, from what was just read (rules in the design, section 2). */
export async function buildLights(input: {
  tenant: TenantListRow;
  branding: Record<string, unknown>;
  /** `tenant_publish_state.published_at !== null`: only then is the live web checked. */
  published: boolean;
  /** The «Catálogo» light, already read from the database (alta-catalog.ts). */
  catalog: Light;
  fetchImpl: typeof fetch;
}): Promise<Record<AltaItemId, Light>> {
  const { tenant, branding } = input;
  const siteUrl = tenant.site_url;
  const waiting: Light = { status: "waiting" };
  return {
    catalog_ready: input.catalog,
    site_saved:
      siteUrl === null
        ? { status: "missing", reason: "no_site" }
        : projectNameFromSiteUrl(siteUrl) === null
          ? { status: "missing", reason: "not_pages_dev" }
          : { status: "ok" },
    turnstile:
      siteUrl === null
        ? waiting
        : confirmedFor(branding, "alta_turnstile", "site_url", siteUrl)
          ? { status: "ok" }
          : { status: "warn", reason: "not_confirmed" },
    telegram: tenant.telegram_ops_chat_id
      ? { status: "ok" }
      : { status: "missing", reason: "no_chat" },
    billing: tenant.web_rebuild_enabled
      ? { status: "ok", data: { paid_until: tenant.paid_until } }
      : {
          status: "missing",
          reason:
            tenant.status === "paused" || tenant.status === "canceled"
              ? "paused"
              : "billing_expired",
          data: { paid_until: tenant.paid_until },
        },
    site_live:
      siteUrl === null || !input.published
        ? waiting
        : await siteLive(siteUrl, input.fetchImpl),
  };
}
