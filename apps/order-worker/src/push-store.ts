import type { PushOutcome, PushTarget } from "./web-push.js";
import {
  supabaseConfig,
  supabaseHeaders,
  type SupabaseEnv,
} from "./supabase-rest.js";

/** Cuántos aparatos por negocio (la base ya los limita a 5; aquí también, por CPU). */
const MAX_TARGETS = 5;
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
/** Un id de fila que se pega en la dirección: solo letras, números y guiones. */
const SAFE_ID = /^[A-Za-z0-9-]{1,64}$/;

function asTarget(row: unknown): PushTarget | null {
  if (row === null || typeof row !== "object") return null;
  const r = row as Record<string, unknown>;
  if (
    typeof r["id"] !== "string" ||
    typeof r["endpoint"] !== "string" ||
    typeof r["p256dh"] !== "string" ||
    typeof r["auth"] !== "string"
  ) {
    return null;
  }
  return {
    id: r["id"],
    endpoint: r["endpoint"],
    p256dh: r["p256dh"],
    auth: r["auth"],
  };
}

/** Los aparatos de un negocio, los más recientes primero. Si algo falla devuelve lista vacía (nunca lanza). */
export async function listPushTargets(
  env: SupabaseEnv,
  tenantId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<PushTarget[]> {
  const cfg = supabaseConfig(env);
  if (!cfg || !UUID_RE.test(tenantId)) return [];
  try {
    const res = await fetchImpl(
      `${cfg.base}/rest/v1/push_subscriptions?tenant_id=eq.${tenantId}&select=id,endpoint,p256dh,auth&order=created_at.desc&limit=${MAX_TARGETS}`,
      { method: "GET", headers: supabaseHeaders(cfg) },
    );
    if (!res.ok) return [];
    const rows: unknown = await res.json();
    if (!Array.isArray(rows)) return [];
    return rows.flatMap((row) => {
      const target = asTarget(row);
      return target ? [target] : [];
    });
  } catch {
    return [];
  }
}

/**
 * Cuántos pedidos nuevos («recibido») tiene el negocio: el número del ícono de la app. Lee el total
 * de la cabecera `content-range` sin bajar filas. `null` si algo falla (nunca lanza).
 */
export async function countNewOrders(
  env: SupabaseEnv,
  tenantId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<number | null> {
  const cfg = supabaseConfig(env);
  if (!cfg || !UUID_RE.test(tenantId)) return null;
  try {
    const res = await fetchImpl(
      `${cfg.base}/rest/v1/orders?tenant_id=eq.${tenantId}&status=eq.recibido&select=order_code&limit=1`,
      {
        method: "GET",
        headers: supabaseHeaders(cfg, { prefer: "count=exact" }),
      },
    );
    if (!res.ok) return null;
    const total = /\/(\d+)$/.exec(res.headers.get("content-range") ?? "");
    return total ? Number(total[1]) : null;
  } catch {
    return null;
  }
}

/**
 * Anota lo que pasó con cada envío: éxito y fallo con su fecha; borra los que el servicio de push
 * dice que ya no existen. Nunca lanza.
 */
export async function recordPushOutcomes(
  env: SupabaseEnv,
  outcomes: PushOutcome[],
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const cfg = supabaseConfig(env);
  if (!cfg) return;
  const safe = outcomes.filter((o) => SAFE_ID.test(o.id));
  const ids = (list: PushOutcome[]) => list.map((o) => o.id).join(",");
  const succeeded = safe.filter((o) => o.ok);
  const failed = safe.filter((o) => !o.ok && !o.gone);
  const gone = safe.filter((o) => o.gone);
  const at = new Date().toISOString();
  const call = async (
    method: "PATCH" | "DELETE",
    list: PushOutcome[],
    body?: Record<string, string>,
  ): Promise<void> => {
    if (list.length === 0) return;
    try {
      await fetchImpl(
        `${cfg.base}/rest/v1/push_subscriptions?id=in.(${ids(list)})`,
        {
          method,
          headers: supabaseHeaders(cfg, { prefer: "return=minimal" }),
          ...(body ? { body: JSON.stringify(body) } : {}),
        },
      );
    } catch {
      /* best-effort */
    }
  };
  await call("PATCH", succeeded, { last_success_at: at });
  await call("PATCH", failed, { last_failure_at: at });
  await call("DELETE", gone);
}
