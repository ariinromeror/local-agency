import { isPanelChangePending } from "@local-saas-engine/core/publish-moment";
import type { AgencyApiEnv } from "./env.js";
import type { PublishMarks } from "./publish-marks.js";
import { supabaseFetch } from "./supabase.js";

export type RunStatus = "queued" | "in_progress" | "success" | "failure";

/**
 * Cuánto cuenta una publicación como «en curso» cuando la lanzó el dueño desde su panel: el
 * workflow no avisa cuando termina, así que es una ventana fija (la misma de `owner-api`).
 */
export const OWNER_PUBLISH_WINDOW_MS = 3 * 60_000;

export type PublishRun = {
  publish_id: string;
  status: RunStatus;
  started_at: string;
  finished_at: string | null;
  run_url: string | null;
  error: string | null;
};

export type PublishState = {
  version: 1;
  published_at: string | null;
  run: PublishRun | null;
};

export type PublishStatus =
  "never_published" | "up_to_date" | "pending" | "publishing" | "failed";

export type PublishViewDto = {
  status: PublishStatus;
  published_at: string | null;
  run: PublishRun | null;
};

export type PublishSummary = {
  tenant_id: string;
  pending: boolean;
  run_status: RunStatus | null;
};

export function emptyPublishState(): PublishState {
  return { version: 1, published_at: null, run: null };
}

export function isRunInFlight(run: PublishRun | null): boolean {
  return run?.status === "queued" || run?.status === "in_progress";
}

function asText(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

function normalizeRun(raw: unknown): PublishRun | null {
  if (raw === null || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const status = r["status"];
  if (
    status !== "queued" &&
    status !== "in_progress" &&
    status !== "success" &&
    status !== "failure"
  ) {
    return null;
  }
  return {
    publish_id: asText(r["publish_id"]) ?? "",
    status,
    started_at: asText(r["started_at"]) ?? "",
    finished_at: asText(r["finished_at"]),
    run_url: asText(r["run_url"]),
    error: asText(r["error"]),
  };
}

/**
 * Lee un estado guardado de cualquier época. Los estados de antes de B7 traen `published`,
 * `pending`, `checked_at`, `check_error` y `snapshot` (con el catálogo del Sheet): se descartan.
 */
function normalizePublishState(raw: unknown): PublishState {
  if (raw === null || typeof raw !== "object") return emptyPublishState();
  const r = raw as Record<string, unknown>;
  return {
    version: 1,
    published_at: asText(r["published_at"]),
    run: normalizeRun(r["run"]),
  };
}

/**
 * Cómo está la tienda, en este orden: publicando (un run del CRM en curso, o el dueño publicó
 * hace menos de 3 minutos) → falló (el último run falló y nadie publicó después) → nunca se
 * publicó → hay cambios del panel posteriores a la publicación → al día.
 */
export function derivePublishStatus(
  state: PublishState,
  marks: PublishMarks,
  nowMs: number,
): PublishStatus {
  const startedMs =
    marks.publish_started_at === null
      ? Number.NaN
      : Date.parse(marks.publish_started_at);
  if (isRunInFlight(state.run)) return "publishing";
  if (!Number.isNaN(startedMs) && nowMs - startedMs < OWNER_PUBLISH_WINDOW_MS) {
    return "publishing";
  }
  if (state.run?.status === "failure") {
    const runStart = Date.parse(state.run.started_at);
    if (Number.isNaN(startedMs) || startedMs <= runStart) return "failed";
  }
  if (marks.publish_started_at === null) return "never_published";
  if (isPanelChangePending(marks.panel_changed_at, marks.publish_started_at)) {
    return "pending";
  }
  return "up_to_date";
}

export function toView(
  state: PublishState,
  marks: PublishMarks,
  nowMs: number,
): PublishViewDto {
  return {
    status: derivePublishStatus(state, marks, nowMs),
    published_at: state.published_at,
    run: state.run,
  };
}

const TABLE = "/rest/v1/tenant_publish_state";

export async function readPublishState(
  env: AgencyApiEnv,
  tenantId: string,
): Promise<PublishState> {
  const res = await supabaseFetch(
    env,
    `${TABLE}?tenant_id=eq.${encodeURIComponent(tenantId)}&select=state`,
    { method: "GET" },
  );
  if (!res.ok) throw new Error(`publish_state_read_failed_${res.status}`);
  const rows = (await res.json()) as { state: unknown }[];
  return normalizePublishState(rows[0]?.state);
}

export async function writePublishState(
  env: AgencyApiEnv,
  tenantId: string,
  state: PublishState,
): Promise<void> {
  const res = await supabaseFetch(env, `${TABLE}?on_conflict=tenant_id`, {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({
      tenant_id: tenantId,
      state,
      run_status: state.run?.status ?? null,
      updated_at: new Date().toISOString(),
    }),
  });
  if (!res.ok) throw new Error(`publish_state_write_failed_${res.status}`);
}

export async function listRunStatuses(
  env: AgencyApiEnv,
): Promise<{ tenant_id: string; run_status: RunStatus | null }[]> {
  const res = await supabaseFetch(env, `${TABLE}?select=tenant_id,run_status`, {
    method: "GET",
  });
  if (!res.ok) throw new Error(`publish_summary_failed_${res.status}`);
  return (await res.json()) as {
    tenant_id: string;
    run_status: RunStatus | null;
  }[];
}

/**
 * Atomically reserves the publish slot (audit V-09). In ONE database statement it stores
 * `queued` (a state whose run is 'queued') if the tenant has no run in flight, or only a
 * stale one (started before `staleBeforeIso`). Returns false when another click got there
 * first; nothing is written then. Never use read-then-write for this: two simultaneous
 * clicks would both pass the check and dispatch the workflow twice.
 */
export async function claimPublishSlot(
  env: AgencyApiEnv,
  tenantId: string,
  queued: PublishState,
  staleBeforeIso: string,
): Promise<boolean> {
  const res = await supabaseFetch(env, "/rest/v1/rpc/claim_publish_slot", {
    method: "POST",
    body: JSON.stringify({
      p_tenant_id: tenantId,
      p_state: queued,
      p_stale_before: staleBeforeIso,
    }),
  });
  if (!res.ok) throw new Error(`publish_slot_claim_failed_${res.status}`);
  return (await res.json()) === true;
}
