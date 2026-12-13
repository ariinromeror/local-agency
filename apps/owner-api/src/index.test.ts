import { afterEach, describe, expect, it, vi } from "vitest";
import { createAuth, type OwnerContext } from "./auth.js";
import type { OwnerApiEnv } from "./env.js";
import { fakeFetch, jsonResponse } from "./fake-fetch.js";
import { ApiError } from "./http.js";
import { createHandler } from "./index.js";

const ORIGIN = "https://panel.example";
const env: OwnerApiEnv = {
  SUPABASE_URL: "https://proj.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "k".repeat(32),
  OWNER_PANEL_ORIGINS: `${ORIGIN},http://localhost:4323`,
};
const CTX: OwnerContext = {
  userId: "u1",
  email: "a@b.co",
  tenantId: "t1",
  tenantName: "Panadería Sol",
  tenantSlug: "panaderia-sol",
  currency: "USD",
  timezone: "America/Guayaquil",
  readOnly: true,
};

const STORE_URL = "https://panaderia-sol.pages.dev";
/** Supabase answering the store-address lookup that `GET /me` now makes. */
const storeFetch = () =>
  fakeFetch(() =>
    jsonResponse([{ kind: "site", external_id: `${STORE_URL}/` }]),
  );

type Auth = ReturnType<typeof createAuth>;
const okAuth: Auth = { resolve: async () => CTX };

function get(path: string, init: RequestInit = {}): Request {
  return new Request(`https://owner.example${path}`, {
    ...init,
    headers: { origin: ORIGIN, ...(init.headers ?? {}) },
  });
}

afterEach(() => vi.restoreAllMocks());

describe("owner-api handler", () => {
  it("GET /health is open and says only who it is", async () => {
    const res = await createHandler({ auth: okAuth })(
      new Request("https://owner.example/health"),
      env,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, service: "owner-api" });
  });

  it("GET /me returns the business with CORS for the panel", async () => {
    const { fetchImpl } = storeFetch();
    const res = await createHandler({ auth: okAuth, fetchImpl })(
      get("/me"),
      env,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      email: "a@b.co",
      tenant: {
        name: "Panadería Sol",
        slug: "panaderia-sol",
        currency: "USD",
        timezone: "America/Guayaquil",
        vertical: null,
        storeUrl: STORE_URL,
      },
      readOnly: true,
    });
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(res.headers.get("vary")).toBe("Origin");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("GET /me tells the rubro of the business", async () => {
    const { fetchImpl } = storeFetch();
    const auth: Auth = {
      resolve: async () => ({ ...CTX, verticalId: "restaurante" }),
    };
    const res = await createHandler({ auth, fetchImpl })(get("/me"), env);
    const body = (await res.json()) as { tenant: { vertical: string | null } };
    expect(body.tenant.vertical).toBe("restaurante");
  });

  it("GET /me with an Origin outside the list → 403 origin_not_allowed, no CORS, auth untouched", async () => {
    const resolve = vi.fn(okAuth.resolve);
    const res = await createHandler({ auth: { resolve } })(
      get("/me", { headers: { origin: "https://evil.example" } }),
      env,
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "origin_not_allowed" });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
    expect(resolve).not.toHaveBeenCalled();
  });

  it("GET /me without Origin → 403 origin_not_allowed", async () => {
    const res = await createHandler({ auth: okAuth })(
      new Request("https://owner.example/me"),
      env,
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "origin_not_allowed" });
  });

  it("OPTIONS from an allowed Origin → 204 with the CORS headers", async () => {
    const res = await createHandler({ auth: okAuth })(
      get("/me", { method: "OPTIONS" }),
      env,
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(res.headers.get("access-control-allow-headers")).toBe(
      "authorization, content-type",
    );
    expect(res.headers.get("access-control-allow-methods")).toBe(
      "GET, POST, PUT, DELETE, OPTIONS",
    );
    expect(res.headers.get("vary")).toBe("Origin");
  });

  it("GET /me?tenant_id=OTHER looks up the store of the session's business", async () => {
    const { fetchImpl, calls } = storeFetch();
    const res = await createHandler({ auth: okAuth, fetchImpl })(
      get("/me?tenant_id=OTHER"),
      env,
    );
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toContain("tenant_id=eq.t1&");
    expect(calls[0]?.url).not.toContain("OTHER");
  });

  it("GET /me → storeUrl null when the business has no site yet", async () => {
    const { fetchImpl } = fakeFetch(() => jsonResponse([]));
    const res = await createHandler({ auth: okAuth, fetchImpl })(
      get("/me"),
      env,
    );
    const body = (await res.json()) as { tenant: { storeUrl: unknown } };
    expect(body.tenant.storeUrl).toBeNull();
  });

  it("OPTIONS from a foreign Origin → 403", async () => {
    const res = await createHandler({ auth: okAuth })(
      get("/me", {
        method: "OPTIONS",
        headers: { origin: "https://x.example" },
      }),
      env,
    );
    expect(res.status).toBe(403);
  });

  it("unknown route → 404 not_found", async () => {
    const res = await createHandler({ auth: okAuth })(get("/nope"), env);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
  });

  it("an ApiError from auth keeps its status and code, with CORS so the panel can read it", async () => {
    const auth: Auth = {
      resolve: async () => {
        throw new ApiError("account_not_linked", 403);
      },
    };
    const res = await createHandler({ auth })(get("/me"), env);
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "account_not_linked" });
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
  });

  it("any other Error → 500 request_failed with no detail, and the log hides the token", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const auth: Auth = {
      resolve: async () => {
        throw new Error(`boom Bearer ${"t".repeat(32)}`);
      },
    };
    const res = await createHandler({ auth })(get("/me"), env);
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "request_failed" });
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).toContain("boom");
    expect(logged).not.toContain("t".repeat(32));
  });

  it("the 121st request from the same IP in a minute → 429 rate_limited", async () => {
    const handle = createHandler({
      auth: okAuth,
      now: () => 1000,
      fetchImpl: storeFetch().fetchImpl,
    });
    const call = () =>
      handle(get("/me", { headers: { "cf-connecting-ip": "1.2.3.4" } }), env);
    for (let i = 0; i < 120; i += 1) expect((await call()).status).toBe(200);
    const res = await call();
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "rate_limited" });
    // Otra IP no se ve afectada.
    const other = await handle(
      get("/me", { headers: { "cf-connecting-ip": "5.6.7.8" } }),
      env,
    );
    expect(other.status).toBe(200);
  });

  it("RATE_MAX lowers the limit and the window resets after a minute", async () => {
    let t = 0;
    const handle = createHandler({
      auth: okAuth,
      now: () => t,
      fetchImpl: storeFetch().fetchImpl,
    });
    const e = { ...env, RATE_MAX: "2" };
    expect((await handle(get("/me"), e)).status).toBe(200);
    expect((await handle(get("/me"), e)).status).toBe(200);
    expect((await handle(get("/me"), e)).status).toBe(429);
    t += 61_000;
    expect((await handle(get("/me"), e)).status).toBe(200);
  });

  it("works end to end with the real auth over a fake Supabase", async () => {
    const { fetchImpl, calls } = fakeFetch((call) =>
      call.url.endsWith("/auth/v1/user")
        ? jsonResponse({ id: "u9", email: "d@x.co" })
        : call.url.includes("/tenant_integrations")
          ? jsonResponse([
              { kind: "site", external_id: "https://cafe-luz.pages.dev" },
            ])
          : jsonResponse([
              {
                tenant_id: "t9",
                name: "Café Luz",
                slug: "cafe-luz",
                currency: "USD",
                timezone: "America/Bogota",
                entitlements: { messaging_enabled: true },
              },
            ]),
    );
    const handle = createHandler({
      auth: createAuth({ fetchImpl }),
      fetchImpl,
    });
    const res = await handle(
      get("/me", { headers: { authorization: `Bearer ${"t".repeat(32)}` } }),
      env,
    );
    expect(await res.json()).toEqual({
      email: "d@x.co",
      tenant: {
        name: "Café Luz",
        slug: "cafe-luz",
        currency: "USD",
        timezone: "America/Bogota",
        vertical: null,
        storeUrl: "https://cafe-luz.pages.dev",
      },
      readOnly: false,
    });
    expect(
      calls.filter((c) => !c.url.endsWith("/rpc/touch_owner_last_seen")),
    ).toHaveLength(3);
  });

  it("GET /me gives the store address in <código>.mimbri.com as it was saved (the QR uses it)", async () => {
    const { fetchImpl } = fakeFetch((call) =>
      call.url.endsWith("/auth/v1/user")
        ? jsonResponse({ id: "u9", email: "d@x.co" })
        : call.url.includes("/tenant_integrations")
          ? jsonResponse([
              { kind: "site", external_id: "https://cafe-luz.mimbri.com/" },
            ])
          : jsonResponse([
              {
                tenant_id: "t9",
                name: "Café Luz",
                slug: "cafe-luz",
                currency: "USD",
                timezone: "America/Bogota",
                entitlements: { messaging_enabled: true },
              },
            ]),
    );
    const handle = createHandler({
      auth: createAuth({ fetchImpl }),
      fetchImpl,
    });
    const res = await handle(
      get("/me", { headers: { authorization: `Bearer ${"t".repeat(32)}` } }),
      env,
    );
    const body = (await res.json()) as { tenant: { storeUrl: string } };
    expect(body.tenant.storeUrl).toBe("https://cafe-luz.mimbri.com");
  });

  it("GET /me without a token → 401 unauthorized", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse({}));
    const handle = createHandler({ auth: createAuth({ fetchImpl }) });
    const res = await handle(get("/me"), env);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "unauthorized" });
    expect(calls).toHaveLength(0);
  });
});

describe("owner-api: CORS on every answer once the Origin is allowed", () => {
  it("429 rate_limited carries CORS so the panel can read it", async () => {
    const handle = createHandler({
      auth: okAuth,
      now: () => 1,
      fetchImpl: storeFetch().fetchImpl,
    });
    const e = { ...env, RATE_MAX: "1" };
    await handle(get("/me"), e);
    const res = await handle(get("/me"), e);
    expect(res.status).toBe(429);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
  });

  it("404 not_found carries CORS", async () => {
    const res = await createHandler({ auth: okAuth })(get("/nope"), env);
    expect(res.status).toBe(404);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
  });

  it("an unknown route from a foreign Origin → 403 origin_not_allowed, no CORS", async () => {
    const res = await createHandler({ auth: okAuth })(
      get("/nope", { headers: { origin: "https://evil.example" } }),
      env,
    );
    expect(res.status).toBe(403);
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("a foreign Origin never spends the rate limit of the panel", async () => {
    const handle = createHandler({
      auth: okAuth,
      now: () => 1,
      fetchImpl: storeFetch().fetchImpl,
    });
    const e = { ...env, RATE_MAX: "1" };
    const evil = { origin: "https://evil.example" };
    await handle(get("/me", { headers: evil }), e);
    await handle(get("/me", { headers: evil }), e);
    expect((await handle(get("/me"), e)).status).toBe(200);
  });
});

describe("owner-api: orders routes", () => {
  const WRITER: OwnerContext = { ...CTX, readOnly: false };
  const writerAuth: Auth = { resolve: async () => WRITER };
  const ROW = {
    order_code: "PED-ABCD1234",
    status: "recibido",
    created_at: "2026-11-10T10:00:00Z",
    confirmed_at: null,
    buyer_name: "Ana",
    customer_wa_id: "593999111222",
    fulfillment_method: "pickup",
    delivery_address: null,
    subtotal_minor: 500,
    order_items: [
      { sku: "PAN-1", name: "Pan", qty: 1, options: {}, unit_price_minor: 500 },
    ],
  };

  function post(path: string, body?: string): Request {
    return get(path, {
      method: "POST",
      ...(body === undefined ? {} : { body }),
    });
  }

  it("GET /orders?status=new lists the owner's orders and ignores ?tenant_id=", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse([ROW]));
    const handle = createHandler({ auth: writerAuth, fetchImpl });
    const res = await handle(get("/orders?status=new&tenant_id=OTHER"), env);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { orders: { code: string }[] };
    expect(body.orders.map((o) => o.code)).toEqual(["PED-ABCD1234"]);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    const url = new URL(calls[0]!.url);
    expect(url.searchParams.get("tenant_id")).toBe("eq.t1");
    expect(calls[0]!.url).not.toContain("OTHER");
  });

  it("GET /orders also works for a read-only business", async () => {
    const { fetchImpl } = fakeFetch(() => jsonResponse([]));
    const res = await createHandler({ auth: okAuth, fetchImpl })(
      get("/orders?status=confirmed"),
      env,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ orders: [], more: false });
  });

  it("GET /orders?status=all&day=2026-02-30 → 400 invalid_day, no Supabase call", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse([]));
    const res = await createHandler({ auth: writerAuth, fetchImpl })(
      get("/orders?status=all&day=2026-02-30"),
      env,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_day" });
    expect(calls).toHaveLength(0);
  });

  it("GET /orders?status=new&sort=random → 400 invalid_sort", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse([]));
    const res = await createHandler({ auth: writerAuth, fetchImpl })(
      get("/orders?status=new&sort=random"),
      env,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_sort" });
    expect(calls).toHaveLength(0);
  });

  it("GET /orders?status=new answers { orders, more: false }", async () => {
    const { fetchImpl } = fakeFetch(() => jsonResponse([ROW]));
    const res = await createHandler({ auth: writerAuth, fetchImpl })(
      get("/orders?status=new"),
      env,
    );
    const body = (await res.json()) as { orders: unknown[]; more: boolean };
    expect(body.orders).toHaveLength(1);
    expect(body.more).toBe(false);
  });

  it("GET /orders?status=todo → 400 invalid_status, no Supabase call", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse([]));
    const res = await createHandler({ auth: writerAuth, fetchImpl })(
      get("/orders?status=todo"),
      env,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_status" });
    expect(calls).toHaveLength(0);
  });

  it("GET /orders without status → 400 invalid_status", async () => {
    const res = await createHandler({ auth: writerAuth })(get("/orders"), env);
    expect(res.status).toBe(400);
  });

  it("POST /orders/abc/confirm → 400 invalid_order_code without calling Supabase", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse({}));
    const res = await createHandler({ auth: writerAuth, fetchImpl })(
      post("/orders/abc/confirm"),
      env,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_order_code" });
    expect(calls).toHaveLength(0);
  });

  it("a lowercase or encoded code is rejected too", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse({}));
    const handle = createHandler({ auth: writerAuth, fetchImpl });
    for (const code of ["ped-abcd1234", "PED-ABCD123", "PED-ABCD1234%3Bx"]) {
      const res = await handle(post(`/orders/${code}/confirm`), env);
      expect(res.status).toBe(400);
    }
    expect(calls).toHaveLength(0);
  });

  it("empty body = force false; the answer is the RPC's", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse({ status: "confirmed", short: [] }),
    );
    const res = await createHandler({ auth: writerAuth, fetchImpl })(
      post("/orders/PED-ABCD1234/confirm"),
      env,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "confirmed", short: [] });
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
      p_tenant: "t1",
      p_order_code: "PED-ABCD1234",
      p_force: false,
    });
  });

  it("force true goes through; tenant_id in the body and in the URL is ignored", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse({ status: "confirmed", short: [] }),
    );
    const res = await createHandler({ auth: writerAuth, fetchImpl })(
      post(
        "/orders/PED-ABCD1234/confirm?tenant_id=OTHER",
        JSON.stringify({ force: true, tenant_id: "OTHER" }),
      ),
      env,
    );
    expect(res.status).toBe(200);
    const sent = JSON.parse(String(calls[0]!.init?.body));
    expect(sent).toEqual({
      p_tenant: "t1",
      p_order_code: "PED-ABCD1234",
      p_force: true,
    });
    expect(calls[0]!.url).not.toContain("OTHER");
  });

  it('{ "force": "si" } → 400 invalid_body; broken JSON too', async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse({}));
    const handle = createHandler({ auth: writerAuth, fetchImpl });
    for (const body of ['{"force":"si"}', "{nope", "[]", "null"]) {
      const res = await handle(post("/orders/PED-ABCD1234/confirm", body), env);
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: "invalid_body" });
    }
    expect(calls).toHaveLength(0);
  });

  it("a body over 4 KB → 413 payload_too_large", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse({}));
    const res = await createHandler({ auth: writerAuth, fetchImpl })(
      post(
        "/orders/PED-ABCD1234/confirm",
        JSON.stringify({ x: "a".repeat(5000) }),
      ),
      env,
    );
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "payload_too_large" });
    expect(calls).toHaveLength(0);
  });

  it("not_found → 404 order_not_found; short → 200 with the list", async () => {
    let answer: unknown = { status: "not_found", short: [] };
    const { fetchImpl } = fakeFetch(() => jsonResponse(answer));
    const handle = createHandler({ auth: writerAuth, fetchImpl });
    const nf = await handle(post("/orders/PED-ZZZZZZZZ/confirm"), env);
    expect(nf.status).toBe(404);
    expect(await nf.json()).toEqual({ error: "order_not_found" });
    const short = [{ sku: "PAN-1", name: "Pan", qty: 3, stock: 1 }];
    answer = { status: "short", short };
    const res = await handle(post("/orders/PED-ABCD1234/confirm"), env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "short", short });
  });

  it("a read-only business cannot confirm: 403 tenant_read_only, RPC untouched", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse({}));
    const res = await createHandler({ auth: okAuth, fetchImpl })(
      post("/orders/PED-ABCD1234/confirm"),
      env,
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "tenant_read_only" });
    expect(calls).toHaveLength(0);
  });

  it("a deadlock in the RPC → 503 service_unavailable (the panel may retry)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse({ code: "40P01", message: "deadlock detected" }, 409),
    );
    const res = await createHandler({ auth: writerAuth, fetchImpl })(
      post("/orders/PED-ABCD1234/confirm"),
      env,
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "service_unavailable" });
  });

  it("wrong method on a known path → 404; OPTIONS on the confirm path → 204", async () => {
    const handle = createHandler({ auth: writerAuth });
    expect(
      (await handle(get("/orders/PED-ABCD1234/confirm"), env)).status,
    ).toBe(404);
    const pre = await handle(
      get("/orders/PED-ABCD1234/confirm", { method: "OPTIONS" }),
      env,
    );
    expect(pre.status).toBe(204);
    expect(pre.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    const pre2 = await handle(get("/orders", { method: "OPTIONS" }), env);
    expect(pre2.status).toBe(204);
  });
  it("GET /sales usa el negocio de la sesión, ignora ?tenant_id= y sirve a un negocio en solo lectura", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse({ count: 0, total_minor: 0, days: [] }),
    );
    const res = await createHandler({ auth: okAuth, fetchImpl })(
      get("/sales?from=2026-11-01&to=2026-11-10&tenant_id=OTHER"),
      env,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      from: "2026-11-01",
      to: "2026-11-10",
      count: 0,
      totalMinor: 0,
      days: [],
    });
    expect(JSON.parse(String(calls[0]!.init?.body))).toMatchObject({
      p_tenant: "t1",
    });
    expect(calls[0]!.url).not.toContain("OTHER");
  });

  it("GET /sales?from=… sin to → 400 invalid_range sin llamar a Supabase", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse({}));
    const res = await createHandler({ auth: okAuth, fetchImpl })(
      get("/sales?from=2026-11-10"),
      env,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "invalid_range" });
    expect(calls).toHaveLength(0);
  });
  it("GET /publish/status usa el negocio de la sesión, ignora ?tenant_id= y sirve a un negocio en solo lectura", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse([
        {
          catalog_source: "panel",
          panel_changed_at: "2026-11-11T11:00:00+00:00",
          publish_started_at: null,
        },
      ]),
    );
    const res = await createHandler({ auth: okAuth, fetchImpl })(
      get("/publish/status?tenant_id=OTHER"),
      env,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      state: "pending",
      lastPublishedAt: null,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain("id=eq.t1");
    expect(calls[0]!.url).not.toContain("OTHER");
  });

  it("GET /publish/status con Supabase caído → 503", async () => {
    const { fetchImpl } = fakeFetch(() => jsonResponse({}, 500));
    const res = await createHandler({ auth: okAuth, fetchImpl })(
      get("/publish/status"),
      env,
    );
    expect(res.status).toBe(503);
  });
});
