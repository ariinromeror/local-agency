import {
  isKnownAccent,
  isKnownFontPair,
  isKnownPalette,
} from "@local-saas-engine/core/store-looks";
import { isPanelChangePending } from "@local-saas-engine/core/publish-moment";
import type { AgencyApiEnv } from "./env.js";
import {
  dispatchPublishWorkflow,
  findPublishRun,
  parseStoreUrl,
} from "./github-publish.js";
import { advanceProvisioning } from "./provisioning.js";
import {
  claimStartedMark,
  clearStartedMark,
  listPublishMarks,
  readPublishMarks,
  type PublishMarks,
} from "./publish-marks.js";
import {
  OWNER_PUBLISH_WINDOW_MS,
  claimPublishSlot,
  isRunInFlight,
  listRunStatuses,
  readPublishState,
  toView,
  writePublishState,
  type PublishRun,
  type PublishState,
  type PublishSummary,
  type PublishViewDto,
} from "./publish-state.js";
import { supabaseFetch } from "./supabase.js";
import { getTenant, type TenantListRow } from "./tenants.js";
import { conflict, notFound, unprocessable } from "./http-errors.js";
import { DEFAULT_THEME_ID } from "./verticals.js";

export const RUN_STALE_MS = 30 * 60 * 1000;
export const RUN_NOT_FOUND_MS = 10 * 60 * 1000;
const CLOCK_SKEW_MS = 60 * 1000;
/** Keeps one summary request under the Worker subrequest limit. */
const MAX_TENANTS_PER_SWEEP = 8;

export type PublishDeps = {
  now?: (() => number) | undefined;
  fetchImpl?: typeof fetch | undefined;
  newId?: (() => string) | undefined;
  getTenant?:
    | ((env: AgencyApiEnv, id: string) => Promise<TenantListRow | null>)
    | undefined;
  markProvisioned?:
    ((env: AgencyApiEnv, tenantId: string) => Promise<void>) | undefined;
  readMarks?:
    | ((env: AgencyApiEnv, tenantId: string) => Promise<PublishMarks>)
    | undefined;
  listMarks?:
    ((env: AgencyApiEnv) => Promise<Map<string, PublishMarks>>) | undefined;
  claimMark?:
    | ((
        env: AgencyApiEnv,
        tenantId: string,
        value: string,
        freeBefore: string,
      ) => Promise<boolean>)
    | undefined;
  clearMark?:
    | ((env: AgencyApiEnv, tenantId: string, only: string) => Promise<void>)
    | undefined;
  hasActiveProducts?:
    ((env: AgencyApiEnv, tenantId: string) => Promise<boolean>) | undefined;
};

function clock(deps: PublishDeps): () => number {
  return deps.now ?? (() => Date.now());
}

async function loadTenant(
  env: AgencyApiEnv,
  tenantId: string,
  deps: PublishDeps,
): Promise<TenantListRow> {
  const tenant = await (deps.getTenant ?? getTenant)(env, tenantId);
  if (!tenant) throw notFound("tenant_not_found");
  return tenant;
}

/** At least one active product: a store with nothing to show must not be published. */
export async function hasActiveProducts(
  env: AgencyApiEnv,
  tenantId: string,
): Promise<boolean> {
  const res = await supabaseFetch(
    env,
    `/rest/v1/catalog_items?tenant_id=eq.${encodeURIComponent(tenantId)}&active=eq.true&select=id&limit=1`,
    { method: "GET" },
  );
  if (!res.ok) throw new Error(`catalog_read_failed_${res.status}`);
  return ((await res.json()) as unknown[]).length > 0;
}

async function markProvisioned(
  env: AgencyApiEnv,
  tenantId: string,
  deps: PublishDeps,
): Promise<void> {
  if (deps.markProvisioned) return deps.markProvisioned(env, tenantId);
  await advanceProvisioning(env, tenantId, {
    step: "pages_rebuild",
    status: "done",
    note: "publicado desde el CRM",
  });
}

function failRun(run: PublishRun, error: string, at: number): PublishRun {
  return {
    ...run,
    status: "failure",
    error,
    finished_at: new Date(at).toISOString(),
  };
}

export async function refreshRun(
  env: AgencyApiEnv,
  tenantId: string,
  deps: PublishDeps = {},
): Promise<PublishState> {
  const state = await readPublishState(env, tenantId);
  const run = state.run;
  if (!run || !isRunInFlight(run)) return state;

  const now = clock(deps)();
  const age = now - Date.parse(run.started_at);

  if (age > RUN_STALE_MS) {
    const next = { ...state, run: failRun(run, "timeout", now) };
    await writePublishState(env, tenantId, next);
    return next;
  }

  let found: Awaited<ReturnType<typeof findPublishRun>>;
  try {
    found = await findPublishRun(
      env,
      run.publish_id,
      new Date(Date.parse(run.started_at) - CLOCK_SKEW_MS).toISOString(),
      deps.fetchImpl,
    );
  } catch {
    return state;
  }

  if (!found) {
    if (age <= RUN_NOT_FOUND_MS) return state;
    const next = { ...state, run: failRun(run, "run_not_found", now) };
    await writePublishState(env, tenantId, next);
    return next;
  }

  if (found.status === "failure") {
    const next = {
      ...state,
      run: { ...failRun(run, "workflow_failed", now), run_url: found.run_url },
    };
    await writePublishState(env, tenantId, next);
    return next;
  }

  if (found.status === "success") {
    const at = new Date(now).toISOString();
    const next: PublishState = {
      ...state,
      published_at: at,
      run: {
        ...run,
        status: "success",
        run_url: found.run_url,
        finished_at: at,
        error: null,
      },
    };
    await writePublishState(env, tenantId, next);
    try {
      await markProvisioned(env, tenantId, deps);
    } catch {
      // best-effort: the provisioning checklist must not break a good publish
    }
    return next;
  }

  const next = {
    ...state,
    run: { ...run, status: found.status, run_url: found.run_url },
  };
  if (next.run.status !== run.status || next.run.run_url !== run.run_url) {
    await writePublishState(env, tenantId, next);
  }
  return next;
}

export async function getPublishView(
  env: AgencyApiEnv,
  tenantId: string,
  deps: PublishDeps = {},
): Promise<PublishViewDto> {
  const state = await refreshRun(env, tenantId, deps);
  const marks = await (deps.readMarks ?? readPublishMarks)(env, tenantId);
  return toView(state, marks, clock(deps)());
}

export async function startPublish(
  env: AgencyApiEnv,
  tenantId: string,
  deps: PublishDeps = {},
): Promise<PublishViewDto> {
  const tenant = await loadTenant(env, tenantId, deps);
  if (!tenant.web_rebuild_enabled)
    throw unprocessable("publish_blocked_billing");
  const store = parseStoreUrl(tenant.site_url);
  if (!store) throw unprocessable("publish_blocked_site_url");
  // Sin chat conectado los pedidos de la tienda no avisarían a nadie (hasta B9).
  if (!tenant.telegram_ops_chat_id) {
    throw unprocessable("publish_blocked_no_telegram");
  }
  if (!(await (deps.hasActiveProducts ?? hasActiveProducts)(env, tenantId))) {
    throw unprocessable("publish_blocked_catalog_empty");
  }

  const now = clock(deps)();
  const startedAt = new Date(now).toISOString();
  const state = await readPublishState(env, tenantId);
  if (
    state.run &&
    isRunInFlight(state.run) &&
    now - Date.parse(state.run.started_at) < RUN_STALE_MS
  ) {
    throw conflict("already_publishing");
  }

  // The shared mark first: if the owner published less than 3 minutes ago, or another click
  // got here first, only one wins this single conditional UPDATE.
  const claimMark = deps.claimMark ?? claimStartedMark;
  const clearMark = deps.clearMark ?? clearStartedMark;
  const freeBefore = new Date(now - OWNER_PUBLISH_WINDOW_MS).toISOString();
  if (!(await claimMark(env, tenantId, startedAt, freeBefore))) {
    throw conflict("already_publishing");
  }

  const publishId = (deps.newId ?? (() => crypto.randomUUID()))();
  const queued: PublishState = {
    ...state,
    run: {
      publish_id: publishId,
      status: "queued",
      started_at: startedAt,
      finished_at: null,
      run_url: null,
      error: null,
    },
  };
  let claimed: boolean;
  try {
    claimed = await claimPublishSlot(
      env,
      tenantId,
      queued,
      new Date(now - RUN_STALE_MS).toISOString(),
    );
  } catch (err) {
    await clearMark(env, tenantId, startedAt).catch(() => {});
    throw err;
  }
  if (!claimed) {
    await clearMark(env, tenantId, startedAt).catch(() => {});
    throw conflict("already_publishing");
  }

  try {
    await dispatchPublishWorkflow(
      env,
      {
        publishId,
        project: store.project,
        themeId: tenant.theme_id ?? DEFAULT_THEME_ID,
        tenantId,
        siteUrl: store.url,
        look: {
          ...(tenant.palette_id && isKnownPalette(tenant.palette_id)
            ? { paletteId: tenant.palette_id }
            : {}),
          ...(tenant.font_pair_id && isKnownFontPair(tenant.font_pair_id)
            ? { fontPairId: tenant.font_pair_id }
            : {}),
          ...(tenant.accent_override && isKnownAccent(tenant.accent_override)
            ? { accentId: tenant.accent_override }
            : {}),
        },
      },
      deps.fetchImpl,
    );
  } catch (err) {
    const failed: PublishState = {
      ...queued,
      run: failRun(queued.run as PublishRun, "dispatch_failed", now),
    };
    await writePublishState(env, tenantId, failed);
    await clearMark(env, tenantId, startedAt).catch(() => {});
    throw err;
  }
  return toView(
    queued,
    { panel_changed_at: null, publish_started_at: startedAt },
    now,
  );
}

export async function refreshInFlightRuns(
  env: AgencyApiEnv,
  deps: PublishDeps = {},
): Promise<void> {
  const inFlight = (await listRunStatuses(env))
    .filter((s) => s.run_status === "queued" || s.run_status === "in_progress")
    .slice(0, MAX_TENANTS_PER_SWEEP);
  for (const s of inFlight) {
    try {
      await refreshRun(env, s.tenant_id, deps);
    } catch {
      // one failing tenant must not stop the sweep
    }
  }
}

/**
 * The list of businesses: «Con cambios» yes/no and the state of the run. It brings the runs in
 * flight up to date first (this replaces the old 5-minute cron), and calls GitHub only if some
 * run is actually in flight.
 */
export async function publishSummary(
  env: AgencyApiEnv,
  deps: PublishDeps = {},
): Promise<PublishSummary[]> {
  await refreshInFlightRuns(env, deps);
  const [statuses, marks] = await Promise.all([
    listRunStatuses(env),
    (deps.listMarks ?? listPublishMarks)(env),
  ]);
  const runStatus = new Map(statuses.map((s) => [s.tenant_id, s.run_status]));
  return [...marks.entries()].map(([tenant_id, m]) => ({
    tenant_id,
    pending: isPanelChangePending(m.panel_changed_at, m.publish_started_at),
    run_status: runStatus.get(tenant_id) ?? null,
  }));
}
