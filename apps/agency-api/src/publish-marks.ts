import type { AgencyApiEnv } from "./env.js";
import { supabaseFetch } from "./supabase.js";

/**
 * Las dos marcas de `tenants` que comparten el panel del dueño y el CRM:
 * `panel_changed_at` (el dueño cambió algo que la tienda muestra) y `publish_started_at`
 * (alguien lanzó una publicación). Textos de Postgres, con microsegundos.
 */
export type PublishMarks = {
  panel_changed_at: string | null;
  publish_started_at: string | null;
};

const EMPTY: PublishMarks = {
  panel_changed_at: null,
  publish_started_at: null,
};

function asText(v: unknown): string | null {
  return typeof v === "string" ? v : null;
}

function marksOf(row: Record<string, unknown> | undefined): PublishMarks {
  if (!row) return { ...EMPTY };
  return {
    panel_changed_at: asText(row["panel_changed_at"]),
    publish_started_at: asText(row["publish_started_at"]),
  };
}

export async function readPublishMarks(
  env: AgencyApiEnv,
  tenantId: string,
): Promise<PublishMarks> {
  const res = await supabaseFetch(
    env,
    `/rest/v1/tenants?id=eq.${encodeURIComponent(tenantId)}&select=panel_changed_at,publish_started_at`,
    { method: "GET" },
  );
  if (!res.ok) throw new Error(`publish_marks_read_failed_${res.status}`);
  const rows = (await res.json()) as Record<string, unknown>[];
  return marksOf(rows[0]);
}

/** Todas las marcas en una sola consulta (la lista del CRM). */
export async function listPublishMarks(
  env: AgencyApiEnv,
): Promise<Map<string, PublishMarks>> {
  const res = await supabaseFetch(
    env,
    "/rest/v1/tenants?select=id,panel_changed_at,publish_started_at",
    { method: "GET" },
  );
  if (!res.ok) throw new Error(`publish_marks_list_failed_${res.status}`);
  const rows = (await res.json()) as Record<string, unknown>[];
  const out = new Map<string, PublishMarks>();
  for (const row of rows) {
    const id = asText(row["id"]);
    if (id) out.set(id, marksOf(row));
  }
  return out;
}

/**
 * Reclama la marca de publicación con UN solo UPDATE condicionado (igual que `owner-api`): solo
 * gana si nadie publicó desde `freeBefore`. Dos clics a la vez, o el CRM y el dueño a la vez, no
 * lanzan dos builds. Devuelve false si otro ya la tenía.
 */
export async function claimStartedMark(
  env: AgencyApiEnv,
  tenantId: string,
  value: string,
  freeBefore: string,
): Promise<boolean> {
  const filter = encodeURIComponent(
    `(publish_started_at.is.null,publish_started_at.lt.${freeBefore})`,
  );
  const res = await supabaseFetch(
    env,
    `/rest/v1/tenants?id=eq.${encodeURIComponent(tenantId)}&or=${filter}&select=id`,
    {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ publish_started_at: value }),
    },
  );
  if (!res.ok) throw new Error(`publish_mark_failed_${res.status}`);
  const rows = (await res.json()) as unknown[];
  return rows.length > 0;
}

/** Borra la marca solo si sigue siendo la nuestra (si el dueño publicó después, no se toca). */
export async function clearStartedMark(
  env: AgencyApiEnv,
  tenantId: string,
  onlyIfEquals: string,
): Promise<void> {
  const res = await supabaseFetch(
    env,
    `/rest/v1/tenants?id=eq.${encodeURIComponent(tenantId)}&publish_started_at=eq.${encodeURIComponent(onlyIfEquals)}`,
    { method: "PATCH", body: JSON.stringify({ publish_started_at: null }) },
  );
  if (!res.ok) throw new Error(`publish_mark_clear_failed_${res.status}`);
}
