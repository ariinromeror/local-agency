import { readCatalogLight } from "./alta-catalog.js";
import { buildLights } from "./alta-lights.js";
import {
  ALTA_STEPS,
  type AltaIssue,
  type AltaItem,
  type AltaStatus,
  type AltaStepId,
  type AltaSummary,
} from "./alta-types.js";
import { mergeBranding } from "./branding.js";
import type { AgencyApiEnv } from "./env.js";
import { badRequest, notFound, unprocessable } from "./http-errors.js";
import { readPublishState } from "./publish-state.js";
import { supabaseFetch } from "./supabase.js";
import { getTenant, type TenantListRow } from "./tenants.js";

export type AltaContext = {
  site_url: string | null;
  store_name: string;
  owner_name: string | null;
  paid_until: string | null;
};

export type AltaView = {
  checked_at: string;
  missing: number;
  warn: number;
  steps: { id: AltaStepId; status: AltaStatus; items: AltaItem[] }[];
  context: AltaContext;
};

export type AltaDeps = {
  now?: (() => number) | undefined;
  fetchImpl?: typeof fetch | undefined;
  readCatalogLight?: typeof readCatalogLight | undefined;
  getTenant?:
    | ((env: AgencyApiEnv, id: string) => Promise<TenantListRow | null>)
    | undefined;
  readBranding?:
    | ((env: AgencyApiEnv, id: string) => Promise<Record<string, unknown>>)
    | undefined;
  readPublishState?:
    | ((
        env: AgencyApiEnv,
        id: string,
      ) => Promise<Awaited<ReturnType<typeof readPublishState>>>)
    | undefined;
  mergeBranding?: typeof mergeBranding | undefined;
};

async function readBrandingOf(
  env: AgencyApiEnv,
  tenantId: string,
): Promise<Record<string, unknown>> {
  const res = await supabaseFetch(
    env,
    `/rest/v1/tenants?id=eq.${encodeURIComponent(tenantId)}&select=branding`,
    { method: "GET" },
  );
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(
      `tenant branding read failed (${res.status}): ${detail.slice(0, 200)}`,
    );
  }
  const rows = (await res.json()) as {
    branding: Record<string, unknown> | null;
  }[];
  if (rows.length === 0) throw notFound("tenant_not_found");
  return rows[0]?.branding ?? {};
}

async function loadTenant(
  env: AgencyApiEnv,
  tenantId: string,
  deps: AltaDeps,
): Promise<TenantListRow> {
  const tenant = await (deps.getTenant ?? getTenant)(env, tenantId);
  if (!tenant) throw notFound("tenant_not_found");
  return tenant;
}

function worst(items: AltaItem[]): AltaStatus {
  const real = items.filter((i) => i.status !== "waiting");
  if (real.length === 0) return "waiting";
  if (real.some((i) => i.status === "missing")) return "missing";
  if (real.some((i) => i.status === "warn")) return "warn";
  return "ok";
}

function contextOf(tenant: TenantListRow): AltaContext {
  return {
    site_url: tenant.site_url,
    store_name: tenant.name,
    owner_name: tenant.owner_name,
    paid_until: tenant.paid_until,
  };
}

/** The 6 lights of the alta, grouped in 4 steps, reviewed live. Saves only a summary. */
export async function runAltaCheck(
  env: AgencyApiEnv,
  tenantId: string,
  deps: AltaDeps = {},
): Promise<AltaView> {
  const tenant = await loadTenant(env, tenantId, deps);

  // Independent reads go together.
  const [branding, publishState, catalog] = await Promise.all([
    (deps.readBranding ?? readBrandingOf)(env, tenantId),
    (deps.readPublishState ?? readPublishState)(env, tenantId),
    (deps.readCatalogLight ?? readCatalogLight)(env, tenant),
  ]);

  const lights = await buildLights({
    tenant,
    branding,
    published: publishState.published_at !== null,
    catalog,
    fetchImpl: deps.fetchImpl ?? globalThis.fetch,
  });

  const steps = ALTA_STEPS.map((s) => {
    const items = s.items.map((id) => ({ id, ...lights[id] }));
    return { id: s.id, status: worst(items), items };
  });
  const all = steps.flatMap((s) => s.items);
  const view: AltaView = {
    checked_at: new Date((deps.now ?? Date.now)()).toISOString(),
    missing: all.filter((i) => i.status === "missing").length,
    warn: all.filter((i) => i.status === "warn").length,
    steps,
    context: contextOf(tenant),
  };

  try {
    await (deps.mergeBranding ?? mergeBranding)(env, tenantId, {
      alta_check: summarizeAlta(view),
    });
  } catch {
    // The review is still useful even if saving its summary failed.
  }
  return view;
}

/** What is stored after each review: the counts and the first thing to fix. */
export function summarizeAlta(view: AltaView): AltaSummary {
  let first_issue: AltaIssue | null = null;
  for (const status of ["missing", "warn"] as const) {
    for (const s of view.steps) {
      const item = s.items.find((i) => i.status === status);
      if (item && first_issue === null) {
        first_issue = {
          step: s.id,
          item: item.id,
          status,
          reason: item.reason ?? null,
        };
      }
    }
  }
  return {
    checked_at: view.checked_at,
    missing: view.missing,
    warn: view.warn,
    first_issue,
  };
}

export type AltaConfirmInput = {
  item: "turnstile";
  done: boolean;
};

export function parseAltaConfirm(body: unknown): AltaConfirmInput {
  if (!body || typeof body !== "object")
    throw badRequest("invalid_alta_confirm");
  const b = body as Record<string, unknown>;
  if (b.item !== "turnstile" || typeof b.done !== "boolean") {
    throw badRequest("invalid_alta_confirm");
  }
  return { item: b.item, done: b.done };
}

/** Saves or clears the manual antibot confirmation (tied to the current web) and re-checks. */
export async function confirmAlta(
  env: AgencyApiEnv,
  tenantId: string,
  input: AltaConfirmInput,
  deps: AltaDeps = {},
): Promise<AltaView> {
  const tenant = await loadTenant(env, tenantId, deps);
  const merge = deps.mergeBranding ?? mergeBranding;
  const key = "alta_turnstile";
  if (!input.done) {
    await merge(env, tenantId, {}, [key]);
  } else {
    if (tenant.site_url === null)
      throw unprocessable("alta_confirm_needs_site");
    const at = new Date((deps.now ?? Date.now)()).toISOString();
    await merge(env, tenantId, {
      [key]: { site_url: tenant.site_url, at },
    });
  }
  return runAltaCheck(env, tenantId, deps);
}
