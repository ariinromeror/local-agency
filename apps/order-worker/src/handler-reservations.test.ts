import { describe, expect, it, vi } from "vitest";
import {
  createHandler,
  type HandlerDeps,
  type OrderWorkerEnv,
} from "./handler.js";
import type { Store } from "./store-lookup.js";

const ORIGIN = "https://casa-sabor.pages.dev";
const store: Store = {
  tenantId: "TA",
  name: "Casa Sabor",
  currency: "USD",
  telegramChatId: null,
  siteUrl: ORIGIN,
};
// 2026-12-13 12:00 UTC
const NOW = Date.UTC(2026, 11, 13, 12, 0, 0);
const env: OrderWorkerEnv = {};
const tsEnv: OrderWorkerEnv = { TURNSTILE_SECRET_KEY: "ts-secret" };

const BODY = {
  name: "Ana",
  phone: "+593991234567",
  day: "2026-12-20",
  time: "21:00",
  people: 4,
  note: "ventana",
};

function post(body: unknown, origin: string | null = ORIGIN) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "cf-connecting-ip": "1.1.1.1",
  };
  if (origin) headers["origin"] = origin;
  return new Request("https://order-worker.example/reservations", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

function make(
  result: "saved" | "not_restaurant" | "throw" = "saved",
  verdict = true,
) {
  const saveReservation = vi.fn<NonNullable<HandlerDeps["saveReservation"]>>(
    async () => {
      if (result === "throw") throw new Error("down");
      return result;
    },
  );
  const handler = createHandler({
    findStore: async (_e, origin) => (origin === ORIGIN ? store : null),
    getPanelCatalog: vi.fn(),
    saveOrder: vi.fn(),
    logOrderEvent: vi.fn(async () => {}),
    saveReservation,
    fetchImpl: (async () =>
      Response.json({
        success: verdict,
        hostname: "casa-sabor.pages.dev",
      })) as unknown as typeof fetch,
    now: () => NOW,
  });
  return { handler, saveReservation };
}

describe("POST /reservations", () => {
  it("datos válidos: 201 y se guarda con los datos limpios", async () => {
    const { handler, saveReservation } = make();
    const res = await handler(post(BODY), env);
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ ok: true });
    expect(saveReservation).toHaveBeenCalledWith(env, "TA", {
      name: "Ana",
      phone: "+593991234567",
      day: "2026-12-20",
      time: "21:00",
      people: 4,
      note: "ventana",
    });
  });

  it("con Turnstile activo y sin token: 403 y no se guarda", async () => {
    const { handler, saveReservation } = make();
    const res = await handler(post(BODY), tsEnv);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "turnstile_failed" });
    expect(saveReservation).not.toHaveBeenCalled();
  });

  it("con Turnstile activo y token bueno: 201", async () => {
    const { handler } = make();
    const res = await handler(
      post({ ...BODY, "cf-turnstile-response": "tok" }),
      tsEnv,
    );
    expect(res.status).toBe(201);
  });

  it("negocio que no es restaurante: 404", async () => {
    const { handler } = make("not_restaurant");
    const res = await handler(post(BODY), env);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
  });

  it("origen desconocido: 403 y no se guarda", async () => {
    const { handler, saveReservation } = make();
    const res = await handler(post(BODY, "https://otra.example"), env);
    expect(res.status).toBe(403);
    expect(saveReservation).not.toHaveBeenCalled();
  });

  it("datos malos: 400 con el campo", async () => {
    const { handler, saveReservation } = make();
    const res = await handler(post({ ...BODY, people: 0 }), env);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "invalid_reservation",
      field: "people",
    });
    expect(saveReservation).not.toHaveBeenCalled();
  });

  it("un día que ya pasó: 400 invalid_day", async () => {
    const { handler } = make();
    const res = await handler(post({ ...BODY, day: "2026-12-01" }), env);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "invalid_reservation",
      field: "day",
    });
  });

  it("base caída: 503", async () => {
    const { handler } = make("throw");
    const res = await handler(post(BODY), env);
    expect(res.status).toBe(503);
  });

  it("el preflight responde 204 solo a una tienda conocida", async () => {
    const { handler } = make();
    const res = await handler(
      new Request("https://order-worker.example/reservations", {
        method: "OPTIONS",
        headers: { origin: ORIGIN, "cf-connecting-ip": "1.1.1.1" },
      }),
      env,
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
  });
});
