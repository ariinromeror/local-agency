import {
  isPanelChangePending,
  parsePgMoment,
} from "@local-saas-engine/core/publish-moment";
import type { OwnerContext } from "./auth.js";
import type { OwnerApiEnv } from "./env.js";
import { ApiError } from "./http.js";
import { IN_PROGRESS_MS } from "./publish.js";
import { supabaseFetch } from "./supabase.js";

type PublishState = "pending" | "publishing" | "published" | "unknown";
export type PublishStatus = {
  state: PublishState;
  lastPublishedAt: string | null;
};

/**
 * Cómo está la tienda respecto a lo que el dueño cambió en el panel. En este orden:
 * hay cambio y (nunca se publicó o el cambio es posterior) → pending; se publicó hace menos de
 * `IN_PROGRESS_MS` → publishing; se publicó → published; si no → unknown.
 * El servidor no sabe cuándo termina el build: «publishing» es una ventana fija.
 */
export function publishState(
  changedAt: string | null,
  startedAt: string | null,
  nowMs: number,
): PublishStatus {
  const started = parsePgMoment(startedAt);
  const lastPublishedAt = startedAt;
  if (isPanelChangePending(changedAt, startedAt)) {
    return { state: "pending", lastPublishedAt };
  }
  if (started) {
    return {
      state: nowMs - started.ms < IN_PROGRESS_MS ? "publishing" : "published",
      lastPublishedAt,
    };
  }
  return { state: "unknown", lastPublishedAt };
}

function asText(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

/** `GET /publish/status`: lee el negocio de la sesión; el estado sale de las marcas del negocio. */
export async function getPublishStatus(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  fetchImpl: typeof fetch,
  now: () => number,
): Promise<PublishStatus> {
  const res = await supabaseFetch(
    fetchImpl,
    env,
    `/rest/v1/tenants?id=eq.${ctx.tenantId}&select=panel_changed_at,publish_started_at`,
  );
  if (!res.ok) {
    console.error("[owner-api]", `publish_status_${res.status}`);
    throw new ApiError("service_unavailable", 503);
  }
  const body: unknown = await res.json().catch(() => null);
  const row: unknown = Array.isArray(body) ? body[0] : null;
  if (row === null || typeof row !== "object") {
    throw new ApiError("service_unavailable", 503);
  }
  const rec = row as Record<string, unknown>;
  return publishState(
    asText(rec["panel_changed_at"]),
    asText(rec["publish_started_at"]),
    now(),
  );
}
