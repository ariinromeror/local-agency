import type { SupabaseEnv } from "./supabase-rest.js";
import type { PushOutcome, PushPayload, PushTarget } from "./web-push.js";

export type PushEnv = SupabaseEnv & {
  /** Secreto: JWK VAPID privado en base64 (`node ops/vapid-keys.mjs`). Sin él no se envía ningún aviso. */
  VAPID_PRIVATE_KEY?: string;
  /** Contacto VAPID (`https:` o `mailto:`), público, en `[vars]`. */
  VAPID_SUBJECT?: string;
};

export type PushNotifyDeps = {
  listTargets: (env: PushEnv, tenantId: string) => Promise<PushTarget[]>;
  send: (input: {
    target: PushTarget;
    payload: PushPayload;
    privateKeyB64: string;
    subject: string;
  }) => Promise<PushOutcome>;
  /** Pedidos nuevos del negocio (`null` si no se pudo contar). Opcional: sin él el aviso va sin conteo. */
  countNew?: (env: PushEnv, tenantId: string) => Promise<number | null>;
  record: (env: PushEnv, outcomes: PushOutcome[]) => Promise<void>;
  logEvent: (
    env: PushEnv,
    tenantId: string,
    action: string,
    detail: Record<string, unknown>,
  ) => Promise<void>;
};

const DEFAULT_SUBJECT = "https://panel.mimbri.com";
const MAX_NAME_CHARS = 100;

/**
 * Avisa de un pedido NUEVO a los aparatos del dueño: uno por uno (cada envío gasta unos 4 ms de CPU),
 * borra los que el servicio de push dice que ya no existen y deja un solo `order_push_failed` si algo
 * más falló (código del pedido y estados; sin endpoints, claves ni datos del comprador).
 * Nunca lanza: el pedido ya está guardado y el comprador ya tiene su respuesta.
 */
export async function notifyOrderPush(
  deps: PushNotifyDeps,
  env: PushEnv,
  input: { tenantId: string; storeName: string; orderCode: string },
): Promise<void> {
  try {
    const privateKeyB64 = env.VAPID_PRIVATE_KEY?.trim();
    if (!privateKeyB64) return;
    const targets = await deps.listTargets(env, input.tenantId);
    if (targets.length === 0) return;

    const count = await deps.countNew?.(env, input.tenantId).catch(() => null);
    const payload: PushPayload = {
      title: `Nuevo pedido ${input.orderCode}`,
      body: Array.from(input.storeName).slice(0, MAX_NAME_CHARS).join(""),
      url: `/pedidos#${input.orderCode}`,
      code: input.orderCode,
      ...(typeof count === "number" && count > 0 ? { count } : {}),
    };
    const subject = env.VAPID_SUBJECT?.trim() || DEFAULT_SUBJECT;

    const outcomes: PushOutcome[] = [];
    for (const target of targets) {
      outcomes.push(
        await deps.send({ target, payload, privateKeyB64, subject }),
      );
    }
    await deps.record(env, outcomes);

    const failed = outcomes.filter((o) => !o.ok && !o.gone);
    if (failed.length > 0) {
      await deps.logEvent(env, input.tenantId, "order_push_failed", {
        order_code: input.orderCode,
        failed: failed.length,
        statuses: failed.map((o) => o.status),
      });
    }
  } catch (e) {
    console.error(
      "[order-worker]",
      "push_notify_failed",
      e instanceof Error ? e.name : "unknown",
    );
  }
}
