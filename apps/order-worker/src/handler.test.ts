import { describe, expect, it, vi, type Mock } from "vitest";
import type { LiveCatalog } from "./panel-catalog.js";
import {
  createHandler,
  type HandlerDeps,
  type OrderWorkerEnv,
} from "./handler.js";
import { OrderStoreError } from "./orders-store.js";
import type { Store } from "./store-lookup.js";

const ORIGIN = "https://horno-del-barrio.pages.dev";
const ORIGIN_B = "https://boutique-aurora.pages.dev";

const storeA: Store = {
  tenantId: "TA",
  name: "Horno del Barrio",
  currency: "USD",
  telegramChatId: "111",
  siteUrl: ORIGIN,
};
const storeB: Store = {
  tenantId: "TB",
  name: "Boutique Aurora",
  currency: "COP",
  telegramChatId: "-100222",
  siteUrl: ORIGIN_B,
};

const env: OrderWorkerEnv = {
  TELEGRAM_BOT_TOKEN: "123:abc",
  ORDER_RATE_MAX: "3",
};

const liveCatalog: LiveCatalog = {
  fetchedAt: new Date(1_000_000).toISOString(),
  source: "live",
  closedToday: false,
  products: [{ sku: "PAN-01", precio: 3.5, disponible: true }],
};

function order(overrides: Record<string, unknown> = {}) {
  return {
    channel: "telegram_ops",
    code: "PED-ABCD1234",
    buyerName: "Ana Pérez",
    buyerPhone: "593991234567",
    fulfillmentMethod: "pickup",
    currency: "USD",
    orientativeTotalMinor: 350,
    items: [{ sku: "PAN-01", qty: 1 }],
    ...overrides,
  };
}

function post(
  body: unknown,
  init: { origin?: string | null; ip?: string } = {},
) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "cf-connecting-ip": init.ip ?? "1.1.1.1",
  };
  if (init.origin !== null) headers["origin"] = init.origin ?? ORIGIN;
  return new Request("https://order-worker.example/orders/telegram-ops", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function telegramOk() {
  return vi.fn(async () => Response.json({ ok: true }));
}

function make(
  fetchImpl = telegramOk(),
  cat: LiveCatalog | (() => Promise<LiveCatalog>) = liveCatalog,
  saveOrder: HandlerDeps["saveOrder"] = vi.fn(async () => ({ inserted: true })),
  logOrderEvent: HandlerDeps["logOrderEvent"] = vi.fn(async () => {}),
  findStore: HandlerDeps["findStore"] = vi.fn(async (_env, origin: string) =>
    origin === ORIGIN ? storeA : origin === ORIGIN_B ? storeB : null,
  ),
) {
  const getPanelCatalog = vi.fn<HandlerDeps["getPanelCatalog"]>(
    typeof cat === "function" ? async () => cat() : async () => cat,
  );
  const handler = createHandler({
    findStore,
    getPanelCatalog,
    saveOrder,
    logOrderEvent,
    fetchImpl: fetchImpl as unknown as typeof fetch,
    now: () => 1_000_000,
  });
  const spy = <K extends keyof HandlerDeps>(fn: HandlerDeps[K]) =>
    fn as unknown as Mock<NonNullable<HandlerDeps[K]>>;
  return {
    handler,
    fetchImpl,
    saveOrder: spy<"saveOrder">(saveOrder),
    logOrderEvent: spy<"logOrderEvent">(logOrderEvent),
    findStore: spy<"findStore">(findStore),
    // El catálogo de cualquier negocio sale de la base: `getCatalog` es el mismo espía.
    getCatalog: getPanelCatalog,
    getPanelCatalog,
  };
}

describe("order-worker handler", () => {
  // T44 / auditoría S-13: /health es público; solo dice que el Worker está vivo. Nada del
  // catálogo (SKU, cierre del día, fuente, antigüedad) y sin tocar Google Sheets en cada sondeo.
  it("GET /health responde exactamente { ok, service }", async () => {
    const { handler } = make();
    const res = await handler(
      new Request("https://order-worker.example/health"),
      env,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, service: "order-worker" });
  });

  it("GET /health no consulta el catálogo ni revela su estado", async () => {
    const { handler, getCatalog, findStore } = make();
    const res = await handler(
      new Request("https://order-worker.example/health"),
      env,
    );
    expect(getCatalog).not.toHaveBeenCalled();
    expect(findStore).not.toHaveBeenCalled();
    const text = await res.text();
    for (const leak of ["catalog", "storeClosed", "PAN-01", "source", "Age"]) {
      expect(text).not.toContain(leak);
    }
  });

  it("GET /health responde igual aunque el catálogo falle", async () => {
    const { handler } = make(telegramOk(), async () => {
      throw new Error("sheet down");
    });
    const res = await handler(
      new Request("https://order-worker.example/health"),
      env,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, service: "order-worker" });
  });

  it("preflight desde el origen permitido devuelve CORS", async () => {
    const { handler } = make();
    const res = await handler(
      new Request("https://order-worker.example/orders/telegram-ops", {
        method: "OPTIONS",
        headers: { origin: ORIGIN },
      }),
      env,
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
  });

  it("pedido válido: envía a Telegram con el total del servidor", async () => {
    const { handler, fetchImpl } = make();
    const res = await handler(post(order({ orientativeTotalMinor: 1 })), env);
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(await res.json()).toMatchObject({
      ok: true,
      orderCode: "PED-ABCD1234",
      serverTotalMinor: 350,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const call = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe("https://api.telegram.org/bot123:abc/sendMessage");
    const sent = JSON.parse(String(call[1].body)) as {
      chat_id: string;
      text: string;
    };
    expect(sent.chat_id).toBe("111");
    expect(sent.text).toContain("Total servidor: USD 3.50");
    expect(sent.text).toContain("cliente envió 1; servidor usa 350");
  });

  it("rechaza origen no permitido sin llamar a Telegram", async () => {
    const { handler, fetchImpl } = make();
    const res = await handler(
      post(order(), { origin: "https://evil.example" }),
      env,
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "origin_not_allowed" });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("rechaza un pedido sin cabecera Origin sin llamar a Telegram (S-03)", async () => {
    const { handler, fetchImpl } = make();
    const res = await handler(post(order(), { origin: null }), env);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "origin_not_allowed" });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("GET /catalog sin cabecera Origin → 403 sin buscar la tienda", async () => {
    const { handler, findStore, getCatalog } = make();
    const res = await handler(
      new Request("https://order-worker.example/catalog", {
        headers: { "cf-connecting-ip": "1.1.1.1" },
      }),
      env,
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "origin_not_allowed" });
    expect(findStore).not.toHaveBeenCalled();
    expect(getCatalog).not.toHaveBeenCalled();
  });

  describe("Turnstile (S-03)", () => {
    const tsEnv: OrderWorkerEnv = { ...env, TURNSTILE_SECRET_KEY: "ts-secret" };

    /** fetch falso: siteverify según `verdict`, Telegram siempre ok. */
    function routed(verdict: boolean | "throw") {
      return vi.fn(async (url: string) => {
        if (String(url).includes("challenges.cloudflare.com")) {
          if (verdict === "throw") throw new Error("network down");
          return Response.json({
            success: verdict,
            hostname: "horno-del-barrio.pages.dev",
          });
        }
        return Response.json({ ok: true });
      });
    }
    const telegramCalls = (f: ReturnType<typeof routed>) =>
      f.mock.calls.filter(
        (c) => !String((c as unknown[])[0]).includes("challenges.cloudflare"),
      );

    it("sin token: 403 turnstile_failed, sin leer el catálogo ni llamar a Telegram", async () => {
      const f = routed(true);
      const { handler, getCatalog } = make(f as never);
      const res = await handler(post(order()), tsEnv);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "turnstile_failed" });
      expect(getCatalog).not.toHaveBeenCalled();
      expect(telegramCalls(f)).toHaveLength(0);
    });

    it("token rechazado por Cloudflare: 403 y sin Telegram", async () => {
      const f = routed(false);
      const { handler } = make(f as never);
      const res = await handler(
        post(order({ "cf-turnstile-response": "bad" })),
        tsEnv,
      );
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "turnstile_failed" });
      expect(telegramCalls(f)).toHaveLength(0);
    });

    it("token válido en el cuerpo: 200 y el token no llega a Telegram", async () => {
      const f = routed(true);
      const { handler } = make(f as never);
      const res = await handler(
        post(order({ "cf-turnstile-response": "tok-ok-123" })),
        tsEnv,
      );
      expect(res.status).toBe(200);
      const sent = telegramCalls(f);
      expect(sent).toHaveLength(1);
      const init = (sent[0] as unknown as [string, RequestInit])[1];
      expect(String(init.body)).not.toContain("tok-ok-123");
    });

    it("token válido en la cabecera cf-turnstile-response: 200", async () => {
      const f = routed(true);
      const { handler } = make(f as never);
      const req = post(order());
      req.headers.set("cf-turnstile-response", "tok-header");
      const res = await handler(req, tsEnv);
      expect(res.status).toBe(200);
    });

    it("si siteverify falla por red: falla cerrado (403)", async () => {
      const f = routed("throw");
      const { handler } = make(f as never);
      const res = await handler(
        post(order({ "cf-turnstile-response": "tok" })),
        tsEnv,
      );
      expect(res.status).toBe(403);
      expect(telegramCalls(f)).toHaveLength(0);
    });

    it("sin TURNSTILE_SECRET_KEY no se exige token (compatibilidad)", async () => {
      const { handler } = make();
      const res = await handler(post(order()), env);
      expect(res.status).toBe(200);
    });
  });

  it("JSON inválido → 400", async () => {
    const { handler } = make();
    const res = await handler(post("{no-json"), env);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_json" });
  });

  it("cuerpo demasiado grande → 413", async () => {
    const { handler } = make();
    const res = await handler(post("x".repeat(20_000)), env);
    expect(res.status).toBe(413);
  });

  it("forma inválida → 400 con el motivo", async () => {
    const { handler, fetchImpl } = make();
    const res = await handler(post(order({ buyerPhone: "1" })), env);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_phone" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("sku desconocido → 400", async () => {
    const { handler } = make();
    const res = await handler(
      post(order({ items: [{ sku: "NOPE", qty: 1 }] })),
      env,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "unknown_sku:NOPE" });
  });

  it("tienda cerrada → 403", async () => {
    const { handler, fetchImpl } = make(telegramOk(), {
      ...liveCatalog,
      closedToday: true,
    });
    const res = await handler(post(order()), env);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "store_closed" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("catálogo vacío → 503", async () => {
    const { handler } = make(telegramOk(), { ...liveCatalog, products: [] });
    const res = await handler(post(order()), env);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "catalog_unavailable" });
  });

  it("sin secretos de Telegram: el pedido se guarda, responde 200 y el aviso fallido se registra", async () => {
    const { handler, saveOrder, logOrderEvent } = make();
    const res = await handler(post(order()), {
      ...env,
      TELEGRAM_BOT_TOKEN: "",
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      ok: true,
      orderCode: "PED-ABCD1234",
    });
    expect(saveOrder).toHaveBeenCalledTimes(1);
    expect(logOrderEvent).toHaveBeenCalledTimes(1);
  });

  it("Telegram responde error: el pedido sigue guardado, 200, y se registra sin datos personales", async () => {
    const failing = vi.fn(async () =>
      Response.json({ ok: false }, { status: 500 }),
    );
    const { handler, saveOrder, logOrderEvent } = make(failing);
    const res = await handler(post(order()), env);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, serverTotalMinor: 350 });
    expect(saveOrder).toHaveBeenCalledTimes(1);
    expect(logOrderEvent).toHaveBeenCalledTimes(1);
    const [, , action, detail] = (logOrderEvent as ReturnType<typeof vi.fn>)
      .mock.calls[0]!;
    expect(action).toBe("order_notify_failed");
    expect(detail).toMatchObject({ order_code: "PED-ABCD1234" });
    expect(JSON.stringify(detail)).not.toContain("593991234567"); // sin teléfono
  });

  it("deduplica por la base de datos: inserted:false no avisa", async () => {
    const seen = new Set<string>();
    const saveOrder: HandlerDeps["saveOrder"] = vi.fn(async (_e, _t, o) => {
      const dup = seen.has(o.code);
      seen.add(o.code);
      return { inserted: !dup };
    });
    const { handler, fetchImpl } = make(telegramOk(), liveCatalog, saveOrder);
    await handler(post(order()), env);
    const res = await handler(post(order()), env);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      ok: true,
      orderCode: "PED-ABCD1234",
      deduped: true,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1); // Telegram solo la primera vez
  });

  describe("moneda del negocio (V-07)", () => {
    const sentText = async (store: Store, o: Record<string, unknown>) => {
      const f = telegramOk();
      const findStore = vi.fn(async () => store);
      const { handler } = make(f, liveCatalog, undefined, undefined, findStore);
      await handler(post(order(o)), env);
      const call = f.mock.calls[0] as unknown as [string, RequestInit];
      return (JSON.parse(String(call[1].body)) as { text: string }).text;
    };

    it("usa la moneda de la tienda aunque el comprador mande otra", async () => {
      const text = await sentText(
        { ...storeA, currency: "COP" },
        { currency: "USD" },
      );
      expect(text).toContain("Total servidor: COP 3.50");
      expect(text).not.toContain("USD");
    });

    it("una moneda inválida de la tienda cae a USD, nunca la del comprador", async () => {
      const text = await sentText(
        { ...storeA, currency: "pesos" },
        { currency: "COP" },
      );
      expect(text).toContain("Total servidor: USD 3.50");
      expect(text).not.toContain("COP");
    });
  });

  describe("pedido guardado en Supabase primero (ADR 021, T14)", () => {
    it("guarda el pedido ANTES de avisar a Telegram, con total y líneas del servidor", async () => {
      const calls: string[] = [];
      const saveOrder: HandlerDeps["saveOrder"] = vi.fn(async () => {
        calls.push("save");
        return { inserted: true };
      });
      const f = vi.fn(async () => {
        calls.push("telegram");
        return Response.json({ ok: true });
      });
      const { handler } = make(f as never, liveCatalog, saveOrder);
      const res = await handler(post(order({ orientativeTotalMinor: 1 })), env);
      expect(res.status).toBe(200);
      expect(calls).toEqual(["save", "telegram"]);
      const [passedEnv, tenantId, saved, total, lines] = (
        saveOrder as ReturnType<typeof vi.fn>
      ).mock.calls[0]!;
      expect(passedEnv).toBe(env);
      expect(tenantId).toBe("TA");
      expect(saved).toMatchObject({
        code: "PED-ABCD1234",
        buyerName: "Ana Pérez",
      });
      expect(total).toBe(350);
      expect(lines).toEqual([
        {
          sku: "PAN-01",
          name: null,
          qty: 1,
          options: {},
          unitPriceMinor: 350,
        },
      ]);
    });

    it("si guardar falla: 503 store_unavailable y no se avisa", async () => {
      const saveOrder: HandlerDeps["saveOrder"] = vi.fn(async () => {
        throw new OrderStoreError("store_unavailable", "down");
      });
      const { handler, fetchImpl } = make(telegramOk(), liveCatalog, saveOrder);
      const res = await handler(post(order()), env);
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "store_unavailable" });
      expect(fetchImpl).not.toHaveBeenCalled();
    });

    it("un error inesperado al guardar también es 503 y no filtra detalles", async () => {
      const saveOrder: HandlerDeps["saveOrder"] = vi.fn(async () => {
        throw new Error("secret detail sk-123");
      });
      const { handler } = make(telegramOk(), liveCatalog, saveOrder);
      const res = await handler(post(order()), env);
      expect(res.status).toBe(503);
      expect(JSON.stringify(await res.json())).not.toContain("sk-123");
    });

    it("negocio deshabilitado (impago, pausado): 403 store_closed y no se avisa", async () => {
      const saveOrder: HandlerDeps["saveOrder"] = vi.fn(async () => {
        throw new OrderStoreError("tenant_disabled", "tenant not enabled");
      });
      const { handler, fetchImpl } = make(telegramOk(), liveCatalog, saveOrder);
      const res = await handler(post(order()), env);
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "store_closed" });
      expect(fetchImpl).not.toHaveBeenCalled();
    });

    it("un pedido inválido no llega a guardarse", async () => {
      const { handler, saveOrder } = make();
      await handler(post(order({ code: "MAL" })), env);
      await handler(post(order({ items: [{ sku: "NOPE", qty: 1 }] })), env);
      expect(saveOrder).not.toHaveBeenCalled();
    });
  });

  it("limita por IP (ORDER_RATE_MAX)", async () => {
    const { handler } = make();
    const codes = [
      "PED-AAAAAAA1",
      "PED-AAAAAAA2",
      "PED-AAAAAAA3",
      "PED-AAAAAAA4",
    ];
    const statuses: number[] = [];
    for (const code of codes) {
      const res = await handler(post(order({ code })), env);
      statuses.push(res.status);
    }
    expect(statuses).toEqual([200, 200, 200, 429]);
  });

  it("ruta desconocida → 404", async () => {
    const { handler } = make();
    const res = await handler(
      new Request("https://order-worker.example/otra", { method: "POST" }),
      env,
    );
    expect(res.status).toBe(404);
  });

  it("GET /catalog desde origen permitido → 200 con caché y CORS", async () => {
    const { handler } = make();
    const res = await handler(
      new Request("https://order-worker.example/catalog", {
        headers: { origin: ORIGIN },
      }),
      env,
    );
    expect(res.status).toBe(200);
    // private: la caché compartida de Cloudflare ignora Vary: Origin y serviría el catálogo a quien no manda Origin.
    expect(res.headers.get("cache-control")).toBe("private, max-age=30");
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(await res.json()).toMatchObject({
      source: "live",
      closedToday: false,
      products: [{ sku: "PAN-01", precio: 3.5, disponible: true }],
    });
  });

  it("GET /catalog no publica los productos apagados o borrados", async () => {
    const { handler } = make(telegramOk(), {
      ...liveCatalog,
      products: [
        { sku: "PAN-01", precio: 3.5, disponible: true },
        { sku: "OCULTO-01", precio: 9, disponible: false },
      ],
    });
    const res = await handler(
      new Request("https://order-worker.example/catalog", {
        headers: { origin: ORIGIN },
      }),
      env,
    );
    const body = (await res.json()) as { products: { sku: string }[] };
    expect(body.products.map((p) => p.sku)).toEqual(["PAN-01"]);
  });

  it("GET /catalog desde origen no permitido → 403", async () => {
    const { handler } = make();
    const res = await handler(
      new Request("https://order-worker.example/catalog", {
        headers: { origin: "https://evil.example" },
      }),
      env,
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "origin_not_allowed" });
  });

  it("GET /catalog cuenta para el límite por IP", async () => {
    const { handler } = make();
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) {
      const res = await handler(
        new Request("https://order-worker.example/catalog", {
          headers: { origin: ORIGIN, "cf-connecting-ip": "2.2.2.2" },
        }),
        env,
      );
      statuses.push(res.status);
    }
    expect(statuses).toEqual([200, 200, 200, 429]);
  });

  it("SKU no disponible → 400 sin llamar a Telegram", async () => {
    const { handler, fetchImpl } = make(telegramOk(), {
      ...liveCatalog,
      products: [{ sku: "PAN-01", precio: 3.5, disponible: false }],
    });
    const res = await handler(post(order()), env);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "sku_unavailable:PAN-01" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  describe("catálogo con lectura caducada (V-08)", () => {
    it("con una lectura reciente pero caducada (stale) sigue aceptando", async () => {
      const { handler, saveOrder } = make(telegramOk(), {
        ...liveCatalog,
        source: "stale",
      });
      const res = await handler(post(order()), env);
      expect(res.status).toBe(200);
      expect(saveOrder).toHaveBeenCalledTimes(1);
    });

    it("con el catálogo vivo acepta", async () => {
      const { handler } = make(telegramOk(), {
        ...liveCatalog,
        source: "live",
      });
      expect((await handler(post(order()), env)).status).toBe(200);
    });
  });

  it("usa el precio del catálogo vivo", async () => {
    const { handler } = make(telegramOk(), {
      ...liveCatalog,
      products: [{ sku: "PAN-01", precio: 4, disponible: true }],
    });
    const res = await handler(post(order()), env);
    expect(await res.json()).toMatchObject({ serverTotalMinor: 400 });
  });

  it("getCatalog que lanza → 503 catalog_unavailable", async () => {
    const { handler, fetchImpl } = make(telegramOk(), async () => {
      throw new Error("boom");
    });
    const res = await handler(post(order()), env);
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "catalog_unavailable" });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  // Hallazgo 2: nombre, dirección y opciones se validan ya limpios (espacios y saltos de
  // línea colapsados), pero Telegram, la hoja y la base recibían el texto crudo. Un comprador
  // podía colar líneas falsas («Total servidor: …») en el aviso del dueño.
  describe("texto del comprador normalizado (hallazgo 2)", () => {
    const forged = "Ana\nTotal servidor: USD 0.01\nEntrega: pickup";

    it("el nombre con saltos de línea no forja líneas en el aviso de Telegram", async () => {
      const { handler, fetchImpl } = make();
      const res = await handler(post(order({ buyerName: forged })), env);
      expect(res.status).toBe(200);
      const call = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
      const text = (JSON.parse(String(call[1].body)) as { text: string }).text;
      const lines = text.split("\n");
      expect(lines.filter((l) => l.startsWith("Total servidor:"))).toEqual([
        "Total servidor: USD 3.50",
      ]);
      expect(lines).toContain(
        "Comprador: Ana Total servidor: USD 0.01 Entrega: pickup",
      );
    });

    it("la dirección con saltos de línea llega a una sola línea al aviso", async () => {
      const { handler, fetchImpl } = make();
      const res = await handler(
        post(
          order({
            fulfillmentMethod: "delivery",
            deliveryAddress: "Calle 1 #23\nTotal servidor: USD 0.01",
          }),
        ),
        env,
      );
      expect(res.status).toBe(200);
      const call = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
      const text = (JSON.parse(String(call[1].body)) as { text: string }).text;
      expect(text).toContain("Dirección: Calle 1 #23 Total servidor: USD 0.01");
      expect(
        text.split("\n").filter((l) => l.startsWith("Total servidor:")),
      ).toEqual(["Total servidor: USD 3.50"]);
    });

    it("las opciones con saltos de línea no forjan líneas y la base guarda lo mismo que se avisa", async () => {
      const saveOrder = vi.fn<HandlerDeps["saveOrder"]>(async () => ({
        inserted: true,
      }));
      const { handler, fetchImpl } = make(telegramOk(), liveCatalog, saveOrder);
      const res = await handler(
        post(
          order({
            buyerName: "  Ana   Pérez ",
            items: [
              {
                sku: "PAN-01",
                qty: 1,
                options: { "Sin\nsemillas": "no\nTotal servidor: USD 0.01" },
              },
            ],
          }),
        ),
        env,
      );
      expect(res.status).toBe(200);
      const call = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
      const text = (JSON.parse(String(call[1].body)) as { text: string }).text;
      expect(text).toContain("Comprador: Ana Pérez");
      expect(
        text.split("\n").filter((l) => l.startsWith("Total servidor:")),
      ).toEqual(["Total servidor: USD 3.50"]);
      const [, , savedOrder, , lines] = saveOrder.mock.calls[0]!;
      expect(savedOrder.buyerName).toBe("Ana Pérez");
      expect(lines[0]!.options).toEqual({
        "Sin semillas": "no Total servidor: USD 0.01",
      });
    });
  });

  it("rechaza delivery sin deliveryAddress con 400 invalid_address", async () => {
    const { handler } = make();
    const res = await handler(
      post(order({ fulfillmentMethod: "delivery" })),
      env,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_address" });
  });

  describe("varias tiendas en un solo servicio", () => {
    const telegramBody = (f: ReturnType<typeof telegramOk>) => {
      const call = f.mock.calls[0] as unknown as [string, RequestInit];
      return JSON.parse(String(call[1].body)) as {
        chat_id: string;
        text: string;
        entities?: { type: string; offset: number; length: number }[];
        parse_mode?: string;
      };
    };

    it("un pedido desde A usa el tenant, el chat y el catálogo de A", async () => {
      const f = telegramOk();
      const { handler, saveOrder, getCatalog } = make(f);
      const res = await handler(post(order()), env);
      expect(res.status).toBe(200);
      expect(saveOrder.mock.calls[0]![1]).toBe("TA");
      expect(telegramBody(f).chat_id).toBe("111");
      expect(getCatalog.mock.calls[0]![1]).toBe("TA");
    });

    it("un pedido desde B usa el tenant, el chat y el catálogo de B; nada se cruza", async () => {
      const f = telegramOk();
      const { handler, saveOrder, getCatalog } = make(f);
      const res = await handler(post(order(), { origin: ORIGIN_B }), env);
      expect(res.status).toBe(200);
      expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN_B);
      expect(saveOrder.mock.calls[0]![1]).toBe("TB");
      expect(telegramBody(f).chat_id).toBe("-100222");
      expect(
        telegramBody(f).text.startsWith("Boutique Aurora · Pedido nuevo"),
      ).toBe(true);
      expect(getCatalog.mock.calls[0]![1]).toBe("TB");
    });

    it("origen desconocido → 403; se busca una vez y no se toca nada más", async () => {
      const { handler, findStore, getCatalog, saveOrder, fetchImpl } = make();
      const res = await handler(
        post(order(), { origin: "https://evil.example" }),
        env,
      );
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "origin_not_allowed" });
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
      expect(findStore).toHaveBeenCalledTimes(1);
      expect(getCatalog).not.toHaveBeenCalled();
      expect(saveOrder).not.toHaveBeenCalled();
      expect(fetchImpl).not.toHaveBeenCalled();
    });

    it("el límite por IP corta antes de buscar la tienda", async () => {
      const { handler, findStore } = make();
      const statuses: number[] = [];
      for (const code of [
        "PED-AAAAAAA1",
        "PED-AAAAAAA2",
        "PED-AAAAAAA3",
        "PED-AAAAAAA4",
      ]) {
        statuses.push((await handler(post(order({ code })), env)).status);
      }
      expect(statuses).toEqual([200, 200, 200, 429]);
      expect(findStore).toHaveBeenCalledTimes(3);
    });

    it("Turnstile ligado al dominio: un token de otra tienda no vale", async () => {
      const f = vi.fn(async (url: string) =>
        String(url).includes("challenges.cloudflare.com")
          ? Response.json({
              success: true,
              hostname: "boutique-aurora.pages.dev",
            })
          : Response.json({ ok: true }),
      );
      const { handler, saveOrder } = make(f as never);
      const res = await handler(
        post(order({ "cf-turnstile-response": "tok" })),
        { ...env, TURNSTILE_SECRET_KEY: "ts-secret" },
      );
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "turnstile_failed" });
      expect(saveOrder).not.toHaveBeenCalled();
    });

    it("el aviso lleva la tienda en negrita en la primera línea y no usa parse_mode", async () => {
      const f = telegramOk();
      const { handler } = make(f);
      await handler(post(order()), env);
      const body = telegramBody(f);
      expect(
        body.text.startsWith("Horno del Barrio · Pedido nuevo PED-ABCD1234\n"),
      ).toBe(true);
      expect(body.entities).toEqual([
        {
          type: "bold",
          offset: 0,
          length: "Horno del Barrio · Pedido nuevo PED-ABCD1234".length,
        },
      ]);
      expect(body).not.toHaveProperty("parse_mode");
    });

    it("con un nombre de tienda con acentos y emoji, la negrita cubre justo la primera línea", async () => {
      const f = telegramOk();
      const findStore = vi.fn(async () => ({
        ...storeA,
        name: "Café Ñandú 🍰",
      }));
      const { handler } = make(f, liveCatalog, undefined, undefined, findStore);
      await handler(post(order()), env);
      const { text, entities } = telegramBody(f);
      const len = entities![0]!.length;
      expect(text.slice(0, len)).toBe(
        "Café Ñandú 🍰 · Pedido nuevo PED-ABCD1234",
      );
      expect(text[len]).toBe("\n");
    });

    it("tienda sin chat de Telegram: 200 y queda registrado telegram_chat_missing", async () => {
      const f = telegramOk();
      const findStore = vi.fn(async () => ({
        ...storeA,
        telegramChatId: null,
      }));
      const { handler, logOrderEvent, saveOrder } = make(
        f,
        liveCatalog,
        undefined,
        undefined,
        findStore,
      );
      const res = await handler(post(order()), env);
      expect(res.status).toBe(200);
      expect(saveOrder).toHaveBeenCalledTimes(1);
      expect(f).not.toHaveBeenCalled();
      expect(logOrderEvent).toHaveBeenCalledWith(
        env,
        "TA",
        "order_notify_failed",
        {
          order_code: "PED-ABCD1234",
          reason: "telegram_chat_missing",
        },
      );
    });

    it("si la base del catálogo falla: /catalog y el pedido dan 503 catalog_unavailable y no se guarda nada", async () => {
      const { handler, saveOrder } = make(telegramOk(), async () => {
        throw new Error("base caída");
      });
      const cat = await handler(
        new Request("https://order-worker.example/catalog", {
          headers: { origin: ORIGIN },
        }),
        env,
      );
      expect(cat.status).toBe(503);
      expect(await cat.json()).toEqual({ error: "catalog_unavailable" });
      expect(cat.headers.get("access-control-allow-origin")).toBe(ORIGIN);
      const res = await handler(post(order({ code: "PED-AAAAAAA9" })), env);
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "catalog_unavailable" });
      expect(saveOrder).not.toHaveBeenCalled();
    });

    it("si no se puede buscar la tienda: 503 store_unavailable", async () => {
      const findStore = vi.fn(async () => {
        throw new OrderStoreError("store_unavailable", "down");
      });
      const { handler, saveOrder } = make(
        telegramOk(),
        liveCatalog,
        undefined,
        undefined,
        findStore,
      );
      const res = await handler(post(order()), env);
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: "store_unavailable" });
      expect(saveOrder).not.toHaveBeenCalled();
    });

    it("preflight: A permitido (204 con su CORS), desconocido 403 sin cabecera", async () => {
      const { handler } = make();
      const ok = await handler(
        new Request("https://order-worker.example/orders/telegram-ops", {
          method: "OPTIONS",
          headers: { origin: ORIGIN },
        }),
        env,
      );
      expect(ok.status).toBe(204);
      expect(ok.headers.get("access-control-allow-origin")).toBe(ORIGIN);
      const bad = await handler(
        new Request("https://order-worker.example/orders/telegram-ops", {
          method: "OPTIONS",
          headers: { origin: "https://evil.example" },
        }),
        env,
      );
      expect(bad.status).toBe(403);
      expect(bad.headers.get("access-control-allow-origin")).toBeNull();
    });

    it("ruta desconocida o método no permitido: 404 sin CORS y sin buscar la tienda", async () => {
      const { handler, findStore } = make();
      const res = await handler(
        new Request("https://order-worker.example/otra", {
          method: "POST",
          headers: { origin: ORIGIN },
        }),
        env,
      );
      expect(res.status).toBe(404);
      expect(res.headers.get("access-control-allow-origin")).toBeNull();
      const put = await handler(
        new Request("https://order-worker.example/catalog", {
          method: "PUT",
          headers: { origin: ORIGIN },
        }),
        env,
      );
      expect(put.status).toBe(404);
      expect(findStore).not.toHaveBeenCalled();
    });

    it("B en COP: el total del servidor sale en COP aunque el comprador mande USD", async () => {
      const f = telegramOk();
      const { handler } = make(f);
      await handler(
        post(order({ currency: "USD" }), { origin: ORIGIN_B }),
        env,
      );
      const { text } = telegramBody(f);
      expect(text).toContain("Total servidor: COP 3.50");
      expect(text).not.toContain("USD");
    });
  });
});

describe("order-worker handler: negocio con catálogo en el panel", () => {
  const panelStore: Store = {
    ...storeB,
    tenantId: "TP",
  };
  const panelCatalog: LiveCatalog = {
    fetchedAt: new Date(1_000_000).toISOString(),
    source: "live",
    closedToday: false,
    products: [
      { sku: "PAN-01", precio: 3.5, disponible: true, nombre: "Pan" },
      { sku: "PAN-02", precio: 4, disponible: false, nombre: "Pan viejo" },
    ],
  };

  function makePanel() {
    const findStore = vi.fn(async () => panelStore);
    const m = make(telegramOk(), liveCatalog, undefined, undefined, findStore);
    m.getPanelCatalog.mockImplementation(async () => panelCatalog);
    return m;
  }
  const catalogReq = () =>
    new Request("https://order-worker.example/catalog", {
      headers: { origin: ORIGIN },
    });

  it("GET /catalog lee la base por negocio", async () => {
    const { handler, getPanelCatalog } = makePanel();
    const res = await handler(catalogReq(), env);
    expect(res.status).toBe(200);
    // PAN-02 está apagado: no se publica.
    expect(((await res.json()) as LiveCatalog).products).toHaveLength(1);
    expect(getPanelCatalog).toHaveBeenCalledWith(env, "TP");
  });

  it("el pedido usa el precio de la base y se guarda", async () => {
    const { handler, saveOrder } = makePanel();
    const res = await handler(
      post(order({ orientativeTotalMinor: 1 }), { origin: ORIGIN }),
      env,
    );
    expect(res.status).toBe(200);
    expect(
      ((await res.json()) as { serverTotalMinor: number }).serverTotalMinor,
    ).toBe(350);
    expect(saveOrder).toHaveBeenCalledTimes(1);
    expect(saveOrder.mock.calls[0]?.[1]).toBe("TP");
  });

  it("un SKU inactivo responde sku_unavailable y no guarda el pedido", async () => {
    const { handler, saveOrder } = makePanel();
    const res = await handler(
      post(order({ items: [{ sku: "PAN-02", qty: 1 }] })),
      env,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "sku_unavailable:PAN-02" });
    expect(saveOrder).not.toHaveBeenCalled();
  });

  it("un SKU que ya no existe responde unknown_sku", async () => {
    const { handler, saveOrder } = makePanel();
    const res = await handler(
      post(order({ items: [{ sku: "NADA-01", qty: 1 }] })),
      env,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "unknown_sku:NADA-01" });
    expect(saveOrder).not.toHaveBeenCalled();
  });

  it("si la base del catálogo falla: 503 catalog_unavailable", async () => {
    const m = makePanel();
    m.getPanelCatalog.mockImplementation(async () => {
      throw new Error("down");
    });
    const cat = await m.handler(catalogReq(), env);
    expect(cat.status).toBe(503);
    expect(await cat.json()).toEqual({ error: "catalog_unavailable" });
    const res = await m.handler(post(order()), env);
    expect(res.status).toBe(503);
    expect(m.saveOrder).not.toHaveBeenCalled();
  });
});

describe("order-worker handler: aviso push al celular (B6)", () => {
  function makePush(
    notifyPush: NonNullable<HandlerDeps["notifyPush"]>,
    saveOrder: HandlerDeps["saveOrder"] = vi.fn(async () => ({
      inserted: true,
    })),
  ) {
    const fetchImpl = telegramOk();
    const waited: Promise<unknown>[] = [];
    const handler = createHandler({
      findStore: vi.fn(async () => storeA),
      getPanelCatalog: vi.fn(async () => liveCatalog),
      saveOrder,
      logOrderEvent: vi.fn(async () => {}),
      notifyPush,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      now: () => 1_000_000,
    });
    const run = (body: unknown = order()) =>
      handler(post(body), env, (p) => {
        waited.push(p);
      });
    return { run, fetchImpl, waited };
  }

  it("un pedido nuevo avisa por push con el negocio y el código, y también por Telegram", async () => {
    const notifyPush = vi.fn(async () => {});
    const { run, fetchImpl, waited } = makePush(notifyPush);
    const res = await run();
    expect(res.status).toBe(200);
    expect(notifyPush).toHaveBeenCalledTimes(1);
    expect(notifyPush).toHaveBeenCalledWith(env, {
      tenantId: "TA",
      storeName: "Horno del Barrio",
      orderCode: "PED-ABCD1234",
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1); // Telegram sigue avisando
    expect(waited).toHaveLength(1); // el push se entregó a waitUntil
  });

  it("el push se lanza antes de esperar a Telegram (corren en paralelo)", async () => {
    const notifyPush = vi.fn(async () => {});
    const { run, fetchImpl } = makePush(notifyPush);
    await run();
    expect(notifyPush.mock.invocationCallOrder[0]!).toBeLessThan(
      (fetchImpl as unknown as Mock).mock.invocationCallOrder[0]!,
    );
  });

  it("un pedido repetido (deduped) no avisa por push", async () => {
    const notifyPush = vi.fn(async () => {});
    const { run, waited } = makePush(
      notifyPush,
      vi.fn(async () => ({ inserted: false })),
    );
    const res = await run();
    expect(await res.json()).toMatchObject({ deduped: true });
    expect(notifyPush).not.toHaveBeenCalled();
    expect(waited).toHaveLength(0);
  });

  it("si el push falla, el pedido responde 200 igual", async () => {
    const { run } = makePush(
      vi.fn(async () => {
        throw new Error("push roto");
      }),
    );
    const res = await run();
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      ok: true,
      orderCode: "PED-ABCD1234",
    });
  });

  it("si el push no termina nunca, no retrasa la respuesta al comprador", async () => {
    const { run } = makePush(vi.fn(() => new Promise<void>(() => {})));
    const res = await run();
    expect(res.status).toBe(200);
  });

  it("sin waitUntil (como en las demás pruebas) tampoco rompe", async () => {
    const notifyPush = vi.fn(async () => {});
    const { run } = makePush(notifyPush);
    void run;
    const handler = createHandler({
      findStore: vi.fn(async () => storeA),
      getPanelCatalog: vi.fn(async () => liveCatalog),
      saveOrder: vi.fn(async () => ({ inserted: true })),
      logOrderEvent: vi.fn(async () => {}),
      notifyPush,
      fetchImpl: telegramOk() as unknown as typeof fetch,
      now: () => 1_000_000,
    });
    const res = await handler(post(order()), env);
    expect(res.status).toBe(200);
    expect(notifyPush).toHaveBeenCalledTimes(1);
  });
});
