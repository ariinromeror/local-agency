import { afterEach, describe, expect, it, vi } from "vitest";
import type { createAuth, OwnerContext } from "./auth.js";
import type { OwnerApiEnv } from "./env.js";
import { fakeFetch, jsonResponse, type FakeCall } from "./fake-fetch.js";
import { createHandler } from "./index.js";

const ORIGIN = "https://panel.example";
const env: OwnerApiEnv = {
  SUPABASE_URL: "https://proj.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "k".repeat(32),
  OWNER_PANEL_ORIGINS: ORIGIN,
  GITHUB_PUBLISH_TOKEN: "gh-token-value",
  GITHUB_REPO: "owner/repo",
};
const T = "11111111-1111-4111-8111-111111111111";
const ID = "33333333-3333-4333-8333-333333333333";
const ING = "44444444-4444-4444-8444-444444444444";
const CTX: OwnerContext = {
  userId: "u1",
  email: "a@b.co",
  tenantId: T,
  tenantName: "Bar Sol",
  tenantSlug: "bar-sol",
  currency: "USD",
  timezone: "America/Guayaquil",
  readOnly: false,
};
type Auth = ReturnType<typeof createAuth>;
const auth = (ctx: OwnerContext): Auth => ({ resolve: async () => ctx });
const UPDATED = "2026-12-13T10:00:00.123456+00:00";

function req(method: string, path: string, body?: unknown): Request {
  return new Request(`https://owner.example${path}`, {
    method,
    headers: { origin: ORIGIN },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

/** Supabase + GitHub falsos. `wasOnWeb` es lo que el plato tenía antes de editarlo. */
function world(o: { wasOnWeb?: boolean; claim?: unknown[] } = {}) {
  const { fetchImpl, calls } = fakeFetch((call: FakeCall) => {
    const url = new URL(call.url);
    const method = call.init?.method ?? "GET";
    if (url.hostname === "api.github.com")
      return new Response(null, { status: 204 });
    if (url.pathname === "/rest/v1/rpc/save_kitchen_dish")
      return jsonResponse({ status: "saved", id: ID, updated_at: UPDATED });
    if (url.pathname === "/rest/v1/rpc/set_kitchen_dish_web")
      return jsonResponse({ status: "saved" });
    if (url.pathname === "/rest/v1/kitchen_dishes" && method === "GET")
      return jsonResponse([{ show_on_web: o.wasOnWeb ?? true }]);
    if (url.pathname === "/rest/v1/kitchen_dishes" && method === "DELETE")
      return jsonResponse([{ id: ID }]);
    if (url.pathname === "/rest/v1/tenants" && method === "GET")
      return jsonResponse([{ branding: { theme_id: "warm-bakery" } }]);
    if (url.pathname === "/rest/v1/tenant_integrations")
      return jsonResponse([
        { kind: "site", external_id: "https://bar-sol.pages.dev" },
      ]);
    if (url.pathname === "/rest/v1/tenants" && method === "PATCH") {
      const b = JSON.parse(String(call.init?.body)) as {
        publish_started_at: string | null;
      };
      return jsonResponse(
        b.publish_started_at === null ? [] : (o.claim ?? [{ id: T }]),
      );
    }
    return new Response("?", { status: 500 });
  });
  const github = () =>
    calls.filter((c) => new URL(c.url).hostname === "api.github.com");
  return { fetchImpl, calls, github };
}

const BODY = {
  name: "Paella",
  salePriceMinor: 1200,
  items: [{ ingredientId: ING, quantity: 2 }],
};

afterEach(() => vi.restoreAllMocks());

describe("la carta se publica sola (D7)", () => {
  it("crear un plato lanza una publicación", async () => {
    const w = world();
    const res = await createHandler({
      auth: auth(CTX),
      fetchImpl: w.fetchImpl,
    })(req("POST", "/kitchen/dishes", BODY), env);
    expect(res.status).toBe(200);
    expect(w.github()).toHaveLength(1);
  });

  it("crear un plato que no se ve en la web no publica y guarda el interruptor", async () => {
    const w = world();
    const res = await createHandler({
      auth: auth(CTX),
      fetchImpl: w.fetchImpl,
    })(req("POST", "/kitchen/dishes", { ...BODY, showOnWeb: false }), env);
    expect(res.status).toBe(200);
    expect(w.github()).toHaveLength(0);
    const rpc = w.calls.find((c) => c.url.includes("set_kitchen_dish_web"));
    expect(JSON.parse(String(rpc!.init?.body))).toMatchObject({
      p_tenant: T,
      p_dish: ID,
      p_show: false,
    });
  });

  it("cambiar precio o receta NO publica", async () => {
    const w = world();
    const res = await createHandler({
      auth: auth(CTX),
      fetchImpl: w.fetchImpl,
    })(
      req("PUT", `/kitchen/dishes/${ID}`, { ...BODY, salePriceMinor: 1300 }),
      env,
    );
    expect(res.status).toBe(200);
    expect(w.github()).toHaveLength(0);
  });

  it("editar sin cambiar «se ve en la web» NO publica", async () => {
    const w = world({ wasOnWeb: true });
    await createHandler({ auth: auth(CTX), fetchImpl: w.fetchImpl })(
      req("PUT", `/kitchen/dishes/${ID}`, { ...BODY, showOnWeb: true }),
      env,
    );
    expect(w.github()).toHaveLength(0);
  });

  it("ocultar un plato lanza una publicación", async () => {
    const w = world({ wasOnWeb: true });
    const res = await createHandler({
      auth: auth(CTX),
      fetchImpl: w.fetchImpl,
    })(req("PUT", `/kitchen/dishes/${ID}`, { ...BODY, showOnWeb: false }), env);
    expect(res.status).toBe(200);
    expect(w.github()).toHaveLength(1);
  });

  it("borrar un plato lanza una publicación", async () => {
    const w = world();
    const res = await createHandler({
      auth: auth(CTX),
      fetchImpl: w.fetchImpl,
    })(req("DELETE", `/kitchen/dishes/${ID}`), env);
    expect(res.status).toBe(200);
    expect(w.github()).toHaveLength(1);
  });

  it("con una publicación en curso el plato se guarda igual", async () => {
    const w = world({ claim: [] });
    const res = await createHandler({
      auth: auth(CTX),
      fetchImpl: w.fetchImpl,
    })(req("POST", "/kitchen/dishes", BODY), env);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "saved", id: ID });
    expect(w.github()).toHaveLength(0);
  });

  it("si la publicación falla (sin configurar) el plato se guarda igual", async () => {
    const w = world();
    const res = await createHandler({
      auth: auth(CTX),
      fetchImpl: w.fetchImpl,
    })(req("POST", "/kitchen/dishes", BODY), {
      ...env,
      GITHUB_PUBLISH_TOKEN: "",
    });
    expect(res.status).toBe(200);
  });
});
