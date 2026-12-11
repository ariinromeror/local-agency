import { afterEach, describe, expect, it, vi } from "vitest";
import type { createAuth, OwnerContext } from "./auth.js";
import type { OwnerApiEnv } from "./env.js";
import { fakeFetch, jsonResponse } from "./fake-fetch.js";
import { createHandler } from "./index.js";

const ORIGIN = "https://panel.example";
const env: OwnerApiEnv = {
  SUPABASE_URL: "https://proj.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "k".repeat(32),
  OWNER_PANEL_ORIGINS: ORIGIN,
};
const T = "11111111-1111-4111-8111-111111111111";
const CTX: OwnerContext = {
  userId: "u1",
  email: "a@b.co",
  tenantId: T,
  tenantName: "Sol",
  tenantSlug: "sol",
  currency: "USD",
  timezone: "America/Guayaquil",
  readOnly: false,
};
type Auth = ReturnType<typeof createAuth>;
const auth = (ctx: OwnerContext): Auth => ({ resolve: async () => ctx });

function req(method: string, path: string, body?: unknown): Request {
  return new Request(`https://owner.example${path}`, {
    method,
    headers: { origin: ORIGIN },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

afterEach(() => vi.restoreAllMocks());

describe("settings routes", () => {
  it("GET /settings devuelve los cinco campos", async () => {
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse([{ store_settings: {} }]),
    );
    const res = await createHandler({ auth: auth(CTX), fetchImpl })(
      req("GET", "/settings"),
      env,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ nombre_negocio: "Sol" });
  });

  it("PUT /settings guarda y no deja elegir otro negocio", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse([{ id: T, store_settings: {} }]),
    );
    const res = await createHandler({ auth: auth(CTX), fetchImpl })(
      req("PUT", "/settings", { nombre_negocio: "Sol", tenant_id: "otro" }),
      env,
    );
    expect(res.status).toBe(200);
    const patch = calls.find((c) => c.init?.method === "PATCH")!;
    expect(patch.url).toContain(`id=eq.${T}`);
    expect(patch.url).not.toContain("otro");
  });

  it("PUT /settings ignora el nombre que llegue: responde el del negocio", async () => {
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse([{ id: T, store_settings: {} }]),
    );
    const res = await createHandler({ auth: auth(CTX), fetchImpl })(
      req("PUT", "/settings", { nombre_negocio: "Otro" }),
      env,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ nombre_negocio: "Sol" });
  });

  it("PUT /settings con un dato malo → 400 con el campo", async () => {
    const { fetchImpl } = fakeFetch(() => jsonResponse([]));
    const res = await createHandler({ auth: auth(CTX), fetchImpl })(
      req("PUT", "/settings", { whatsapp: "12" }),
      env,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "invalid_settings",
      field: "whatsapp",
    });
  });

  it("PUT /settings con portada de otra web → 400 cover", async () => {
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse([{ id: T, store_settings: {} }]),
    );
    const res = await createHandler({ auth: auth(CTX), fetchImpl })(
      req("PUT", "/settings", {
        nombre_negocio: "Sol",
        portada_url: "https://evil.example/x.webp",
      }),
      env,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "invalid_settings",
      field: "cover",
    });
  });

  it("PUT /settings en solo lectura → 403", async () => {
    const { fetchImpl } = fakeFetch(() => jsonResponse([]));
    const res = await createHandler({
      auth: auth({ ...CTX, readOnly: true }),
      fetchImpl,
    })(req("PUT", "/settings", { nombre_negocio: "Sol" }), env);
    expect(res.status).toBe(403);
  });
});
