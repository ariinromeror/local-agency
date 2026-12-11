import { isPushEndpoint } from "@local-saas-engine/core/push-endpoint";
import type { OwnerContext } from "./auth.js";
import type { OwnerApiEnv } from "./env.js";
import { ApiError } from "./http.js";
import { supabaseFetch } from "./supabase.js";

/** Lo que el panel dice del aparato; solo informativo (no se fía de la etiqueta). */
type PushPlatform = "ios" | "android" | "escritorio" | "otra";

export type SubscribeInput = {
  endpoint: string;
  p256dh: string;
  auth: string;
  platform: PushPlatform;
};

const PLATFORMS = new Set<string>(["ios", "android", "escritorio", "otra"]);
const BASE64URL = /^[A-Za-z0-9_-]+$/;

function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    throw new ApiError("invalid_subscription", 400);
  }
}

/** La clave pública VAPID para que el navegador pueda suscribirse; sin ella los avisos no están listos (503). */
export function getPushConfig(env: OwnerApiEnv): { publicKey: string } {
  const publicKey = (env.VAPID_PUBLIC_KEY ?? "").trim();
  if (publicKey === "") throw new ApiError("push_unavailable", 503);
  return { publicKey };
}

/**
 * `{ subscription: { endpoint, keys: { p256dh, auth } }, platform? }` → los datos validados.
 * El `endpoint` debe ser de un servicio de push conocido (el order-worker le hace `fetch`).
 */
export function parseSubscribeBody(raw: string): SubscribeInput {
  const body = asRecord(parseJson(raw));
  const sub = asRecord(body?.["subscription"]);
  const keys = asRecord(sub?.["keys"]);
  const endpoint = sub?.["endpoint"];
  const p256dh = keys?.["p256dh"];
  const auth = keys?.["auth"];
  if (
    !isPushEndpoint(endpoint) ||
    typeof p256dh !== "string" ||
    !BASE64URL.test(p256dh) ||
    p256dh.length < 80 ||
    p256dh.length > 100 ||
    typeof auth !== "string" ||
    !BASE64URL.test(auth) ||
    auth.length < 20 ||
    auth.length > 30
  ) {
    throw new ApiError("invalid_subscription", 400);
  }
  const platform = body?.["platform"];
  return {
    endpoint,
    p256dh,
    auth,
    platform:
      typeof platform === "string" && PLATFORMS.has(platform)
        ? (platform as PushPlatform)
        : "otra",
  };
}

/** `{ endpoint }` del aparato que se da de baja. */
export function parseUnsubscribeBody(raw: string): string {
  const endpoint = asRecord(parseJson(raw))?.["endpoint"];
  if (!isPushEndpoint(endpoint))
    throw new ApiError("invalid_subscription", 400);
  return endpoint;
}

/** Guarda el aparato para el negocio y el usuario de la SESIÓN (nunca los del cuerpo). */
export async function saveSubscription(
  env: OwnerApiEnv,
  owner: OwnerContext,
  input: SubscribeInput,
  fetchImpl: typeof fetch,
): Promise<{ ok: true }> {
  // La función no devuelve nada (PostgREST contesta 204 sin cuerpo): por eso no se usa `callRpc`.
  const res = await supabaseFetch(
    fetchImpl,
    env,
    "/rest/v1/rpc/save_push_subscription",
    {
      method: "POST",
      body: JSON.stringify({
        p_tenant_id: owner.tenantId,
        p_user_id: owner.userId,
        p_endpoint: input.endpoint,
        p_p256dh: input.p256dh,
        p_auth: input.auth,
        p_platform: input.platform,
      }),
    },
  );
  if (!res.ok) {
    console.error("[owner-api]", `push_save_status_${res.status}`);
    throw new ApiError("service_unavailable", 503);
  }
  return { ok: true };
}

/** Borra el aparato, pero solo si es del negocio de la sesión. */
export async function deleteSubscription(
  env: OwnerApiEnv,
  owner: OwnerContext,
  endpoint: string,
  fetchImpl: typeof fetch,
): Promise<{ ok: true }> {
  const res = await supabaseFetch(
    fetchImpl,
    env,
    `/rest/v1/push_subscriptions?tenant_id=eq.${owner.tenantId}&endpoint=eq.${encodeURIComponent(endpoint)}`,
    { method: "DELETE", headers: { prefer: "return=minimal" } },
  );
  if (!res.ok) {
    console.error("[owner-api]", `push_delete_status_${res.status}`);
    throw new ApiError("service_unavailable", 503);
  }
  return { ok: true };
}
