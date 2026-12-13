import type { LiveCatalog } from "./panel-catalog.js";
import { OrderStoreError } from "./orders-store.js";
import type { PushEnv } from "./push-notify.js";
import type { Store } from "./store-lookup.js";
import type { SupabaseEnv } from "./supabase-rest.js";
import { parseReservationFields } from "@local-saas-engine/core/reservation-input";
import type { ReservationFields } from "@local-saas-engine/core/reservation-input";
import { addDays, dayInZone } from "@local-saas-engine/core/local-day";
import { verifyTurnstile } from "./turnstile.js";
import {
  buildOrderLines,
  formatTelegramMessage,
  liveToRows,
  normalizeOrder,
  recalculateTotalMinor,
  resolveStoreCurrency,
  validateOrderShape,
  type OrderInput,
  type OrderLine,
  type TelegramAlert,
} from "./order.js";

export type OrderWorkerEnv = SupabaseEnv &
  PushEnv & {
    /** Secreto: `wrangler secret put TELEGRAM_BOT_TOKEN`. */
    TELEGRAM_BOT_TOKEN?: string;
    /** Pedidos máximos por IP por minuto (por isolate). Por defecto 30. */
    ORDER_RATE_MAX?: string;
    /**
     * Secreto: clave secreta de Cloudflare Turnstile. Si está definida, todo pedido
     * debe traer un token válido (campo `cf-turnstile-response` del cuerpo o cabecera
     * del mismo nombre) emitido para el dominio de la tienda que hace la petición.
     * Sin ella no se exige (compatibilidad hasta configurarla).
     */
    TURNSTILE_SECRET_KEY?: string;
  };

export type HandlerDeps = {
  /** La tienda dueña de una web (Origin); `null` si no es de ninguna. Lanza si no se puede saber. */
  findStore: (env: OrderWorkerEnv, origin: string) => Promise<Store | null>;
  /** Catálogo de un negocio (tabla catalog_items). */
  getPanelCatalog: (
    env: OrderWorkerEnv,
    tenantId: string,
  ) => Promise<LiveCatalog>;
  /**
   * Saves the order in Supabase (idempotent). Runs BEFORE any notification: `inserted: false`
   * means the order code was already stored. Throws OrderStoreError on any failure.
   */
  saveOrder: (
    env: OrderWorkerEnv,
    tenantId: string,
    order: OrderInput,
    totalMinor: number,
    lines: OrderLine[],
  ) => Promise<{ inserted: boolean }>;
  /** Best-effort record of a failed notification in error_log (never throws). */
  logOrderEvent: (
    env: OrderWorkerEnv,
    tenantId: string,
    action: string,
    detail: Record<string, unknown>,
  ) => Promise<void>;
  /**
   * Aviso de pedido nuevo al celular del dueño (Web Push, B6). Nunca debe lanzar; si lo hace, se
   * ignora. Corre en `waitUntil`: no retrasa la respuesta al comprador.
   */
  notifyPush?: (
    env: OrderWorkerEnv,
    input: { tenantId: string; storeName: string; orderCode: string },
  ) => Promise<void>;
  /**
   * Guarda una reserva hecha desde la web (queda «pendiente»). `not_restaurant` si el negocio
   * no es de ese rubro. Lanza si no se puede guardar. Sin esto, `/reservations` no existe.
   */
  saveReservation?: (
    env: OrderWorkerEnv,
    tenantId: string,
    fields: ReservationFields,
  ) => Promise<"saved" | "not_restaurant">;
  fetchImpl?: typeof fetch;
  now?: () => number;
};

const MAX_BODY_CHARS = 16_384;
const RATE_WINDOW_MS = 60_000;

function json(
  body: unknown,
  status: number,
  extra: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...extra },
  });
}

/** CORS de una tienda ya reconocida: solo ella puede leer la respuesta. */
function corsHeaders(origin: string): Record<string, string> {
  return {
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    "access-control-max-age": "86400",
    "access-control-allow-origin": origin,
    vary: "Origin",
  };
}

export function createHandler(deps: HandlerDeps) {
  const doFetch = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;
  // Estado en memoria: vale por isolate (suficiente para el piloto).
  const rateBuckets = new Map<string, { start: number; count: number }>();

  function allowRate(key: string, max: number): boolean {
    const t = now();
    let b = rateBuckets.get(key);
    if (!b || t - b.start > RATE_WINDOW_MS) {
      b = { start: t, count: 0 };
      rateBuckets.set(key, b);
    }
    b.count += 1;
    return b.count <= max;
  }

  async function sendTelegram(
    env: OrderWorkerEnv,
    chatId: string | null,
    alert: TelegramAlert,
  ): Promise<void> {
    const token = env.TELEGRAM_BOT_TOKEN?.trim();
    const chat = chatId?.trim();
    if (!chat) throw new Error("telegram_chat_missing");
    if (!token) throw new Error("telegram_secrets_missing");
    const res = await doFetch(
      `https://api.telegram.org/bot${token}/sendMessage`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          chat_id: chat,
          text: alert.text,
          entities: alert.entities,
          disable_web_page_preview: true,
        }),
      },
    );
    const body = (await res.json().catch(() => ({}))) as { ok?: boolean };
    if (!res.ok || body.ok !== true) {
      throw new Error(`telegram_send_failed:${res.status}`);
    }
  }

  return async function handle(
    request: Request,
    env: OrderWorkerEnv,
    /** `ctx.waitUntil` del Worker: deja terminar el aviso al celular después de responder. */
    waitUntil: (promise: Promise<unknown>) => void = (p) => {
      void p.catch(() => {});
    },
  ): Promise<Response> {
    const path = new URL(request.url).pathname.replace(/\/$/, "") || "/";

    // Público y sin datos: solo dice que el Worker está vivo (auditoría S-13). No busca la
    // tienda ni toca la base en cada sondeo.
    if (request.method === "GET" && path === "/health") {
      return json({ ok: true, service: "order-worker" }, 200);
    }

    const isCatalog = request.method === "GET" && path === "/catalog";
    const isPreflight =
      request.method === "OPTIONS" &&
      (path === "/catalog" ||
        path === "/orders/telegram-ops" ||
        (path === "/reservations" && deps.saveReservation !== undefined));
    const isOrder =
      request.method === "POST" && path === "/orders/telegram-ops";
    const isReservation =
      request.method === "POST" &&
      path === "/reservations" &&
      deps.saveReservation !== undefined;
    if (!isCatalog && !isPreflight && !isOrder && !isReservation) {
      return json({ error: "not_found" }, 404);
    }

    const rateMax = Number(env.ORDER_RATE_MAX) || 30;
    const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
    if (!allowRate(ip, rateMax)) {
      return json({ error: "rate_limited" }, 429);
    }

    // Quién llama: la web de una tienda. Sin Origin, o de una web que no es de ninguna tienda,
    // no hay CORS ni datos. CORS solo frena navegadores; aquí también se corta.
    const origin = request.headers.get("origin");
    if (!origin) return json({ error: "origin_not_allowed" }, 403);

    let store: Store | null;
    try {
      store = await deps.findStore(env, origin);
    } catch (e) {
      console.error("[order-worker]", e instanceof Error ? e.message : e);
      return json({ error: "store_unavailable" }, 503);
    }
    if (!store) return json({ error: "origin_not_allowed" }, 403);

    const cors = corsHeaders(origin);
    if (isPreflight) return new Response(null, { status: 204, headers: cors });

    // El catálogo de toda tienda sale de la base, por negocio.
    const readCatalog = () => deps.getPanelCatalog(env, store.tenantId);

    if (isCatalog) {
      try {
        const live = await readCatalog();
        // Lo que el dueño apagó o borró no se publica: la web trata un SKU ausente como «no
        // disponible» (applyOverlay), así que no hace falta mandar su nombre ni su precio.
        const visible = {
          ...live,
          products: live.products.filter((p) => p.disponible),
        };
        return json(visible, 200, {
          ...cors,
          "cache-control": "private, max-age=30",
        });
      } catch {
        return json({ error: "catalog_unavailable" }, 503, cors);
      }
    }

    const raw = await request.text();
    if (raw.length > MAX_BODY_CHARS) {
      return json({ error: "payload_too_large" }, 413, cors);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return json({ error: "invalid_json" }, 400, cors);
    }

    // Antirrobot: antes de validar el pedido y de leer el catálogo.
    const turnstileSecret = env.TURNSTILE_SECRET_KEY?.trim();
    if (turnstileSecret) {
      const bodyToken =
        parsed && typeof parsed === "object"
          ? (parsed as Record<string, unknown>)["cf-turnstile-response"]
          : undefined;
      const token =
        request.headers.get("cf-turnstile-response") ??
        (typeof bodyToken === "string" ? bodyToken : null);
      if (
        !(await verifyTurnstile(
          token,
          ip,
          turnstileSecret,
          new URL(origin).hostname,
          doFetch,
        ))
      ) {
        return json({ error: "turnstile_failed" }, 403, cors);
      }
    }

    if (isReservation && deps.saveReservation) {
      const fields = parseReservationFields(parsed);
      if (!fields.ok) {
        return json(
          { error: "invalid_reservation", field: fields.field },
          400,
          cors,
        );
      }
      // Un día ya pasado (con un día de margen por las zonas horarias) no es una reserva.
      const yesterday = addDays(dayInZone(now(), "UTC"), -1);
      if (fields.value.day < yesterday) {
        return json({ error: "invalid_reservation", field: "day" }, 400, cors);
      }
      try {
        const result = await deps.saveReservation(
          env,
          store.tenantId,
          fields.value,
        );
        if (result === "not_restaurant") {
          return json({ error: "not_found" }, 404, cors);
        }
      } catch (e) {
        console.error("[order-worker]", e instanceof Error ? e.message : e);
        return json({ error: "store_unavailable" }, 503, cors);
      }
      return json({ ok: true }, 201, cors);
    }

    const shapeErr = validateOrderShape(parsed);
    if (shapeErr) return json({ error: shapeErr }, 400, cors);
    const order = normalizeOrder(parsed as OrderInput);

    let live: LiveCatalog;
    try {
      live = await readCatalog();
    } catch {
      return json({ error: "catalog_unavailable" }, 503, cors);
    }
    if (live.closedToday) return json({ error: "store_closed" }, 403, cors);
    const rows = liveToRows(live);
    if (rows.length === 0) {
      return json({ error: "catalog_unavailable" }, 503, cors);
    }

    const recalc = recalculateTotalMinor(order.items, rows);
    if (!recalc.ok) return json({ error: recalc.error }, 400, cors);

    // ADR 021: el pedido se guarda ANTES de avisar. Si no se puede guardar no se acepta
    // (el comprador reintenta con el mismo código: es idempotente); lo que ya está
    // guardado no se vuelve a avisar.
    let saved: { inserted: boolean };
    try {
      saved = await deps.saveOrder(
        env,
        store.tenantId,
        order,
        recalc.totalMinor,
        buildOrderLines(order.items, rows),
      );
    } catch (e) {
      console.error("[order-worker]", e instanceof Error ? e.message : e);
      if (e instanceof OrderStoreError && e.code === "tenant_disabled") {
        return json({ error: "store_closed" }, 403, cors);
      }
      return json({ error: "store_unavailable" }, 503, cors);
    }
    if (!saved.inserted) {
      return json(
        { ok: true, orderCode: order.code, deduped: true },
        200,
        cors,
      );
    }

    // Aviso al celular: arranca ya y sigue en paralelo con Telegram, fuera de la respuesta.
    if (deps.notifyPush) {
      waitUntil(
        deps
          .notifyPush(env, {
            tenantId: store.tenantId,
            storeName: store.name,
            orderCode: order.code,
          })
          .catch(() => {}),
      );
    }

    // Avisos: el pedido ya está a salvo, así que un fallo aquí no lo pierde ni cambia la
    // respuesta al comprador; queda registrado en error_log (sin datos personales).
    try {
      await sendTelegram(
        env,
        store.telegramChatId,
        formatTelegramMessage(order, recalc.totalMinor, {
          currency: resolveStoreCurrency(store.currency),
          storeName: store.name,
          catalog: rows,
        }),
      );
    } catch (e) {
      const reason = e instanceof Error ? e.message : "unknown";
      console.error("[order-worker]", reason);
      await deps.logOrderEvent(env, store.tenantId, "order_notify_failed", {
        order_code: order.code,
        reason,
      });
    }

    return json(
      { ok: true, orderCode: order.code, serverTotalMinor: recalc.totalMinor },
      200,
      cors,
    );
  };
}
