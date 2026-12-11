import { describe, expect, it } from "vitest";
import { runChecks } from "./deploy-checks.mjs";

const CFG = {
  agencyApi: "https://agency.example",
  orderWorker: "https://orders.example",
  siteOrigin: "https://tienda.example",
  crmOrigin: "https://crm.example",
};

/** A fake of a correctly configured deployment. `over` replaces individual answers. */
function fakeFetch(over = {}) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const u = new URL(url);
    const method = init.method ?? "GET";
    const origin = init.headers?.origin;
    calls.push({ method, url: String(url), origin, body: init.body });
    const key = `${method} ${u.origin}${u.pathname}`;
    if (over[key]) return over[key](origin);
    if (key === "GET https://agency.example/tenants")
      return new Response("{}", { status: 401 });
    if (key === "GET https://orders.example/health") {
      return Response.json({ ok: true, service: "order-worker" });
    }
    if (key === "OPTIONS https://orders.example/orders/telegram-ops") {
      return origin === CFG.siteOrigin
        ? new Response(null, {
            status: 204,
            headers: { "access-control-allow-origin": origin },
          })
        : new Response(null, { status: 204 });
    }
    if (key === "GET https://orders.example/catalog") {
      return origin === CFG.siteOrigin
        ? Response.json(
            { items: [] },
            { headers: { "access-control-allow-origin": origin } },
          )
        : Response.json({ error: "origin_not_allowed" }, { status: 403 });
    }
    if (key === "POST https://orders.example/orders/telegram-ops") {
      return origin === CFG.siteOrigin
        ? Response.json({ error: "turnstile_failed" }, { status: 403 })
        : Response.json({ error: "origin_not_allowed" }, { status: 403 });
    }
    return new Response("not found", { status: 404 });
  };
  fn.calls = calls;
  return fn;
}

const byId = (results) => Object.fromEntries(results.map((r) => [r.id, r]));

describe("runChecks", () => {
  it("passes every check against a correctly configured deployment", async () => {
    const results = await runChecks(CFG, fakeFetch());
    expect(results.length).toBeGreaterThanOrEqual(6);
    expect(results.filter((r) => !r.passed)).toEqual([]);
  });

  it("each result names its task, a check and a detail", async () => {
    for (const r of await runChecks(CFG, fakeFetch())) {
      expect(r.id).toMatch(/^[A-Z]\d+$/);
      expect(r.task).toMatch(/^T\d+/);
      expect(r.name.length).toBeGreaterThan(5);
      expect(typeof r.detail).toBe("string");
    }
  });

  it("passes A1/A2 when Cloudflare Access redirects to its login page (also protected, not just a bare 401)", async () => {
    const results = byId(
      await runChecks(
        CFG,
        fakeFetch({
          "GET https://agency.example/tenants": () =>
            new Response(null, {
              status: 302,
              headers: {
                location:
                  "https://example.cloudflareaccess.com/cdn-cgi/access/login/agency.example",
              },
            }),
        }),
      ),
    );
    expect(results.A1.passed).toBe(true);
    expect(results.A2.passed).toBe(true);
  });

  it("fails when the agency API answers 200 without credentials (T01)", async () => {
    const results = byId(
      await runChecks(
        CFG,
        fakeFetch({
          "GET https://agency.example/tenants": () => Response.json([]),
        }),
      ),
    );
    expect(results.A1.passed).toBe(false);
    expect(results.A2.passed).toBe(false);
  });

  it("fails when /health leaks catalog data (T44)", async () => {
    const results = byId(
      await runChecks(
        CFG,
        fakeFetch({
          "GET https://orders.example/health": () =>
            Response.json({
              ok: true,
              service: "order-worker",
              catalogSkus: 3,
            }),
        }),
      ),
    );
    expect(results.W1.passed).toBe(false);
  });

  it("fails when an order without Origin is not rejected with 403 (T05)", async () => {
    const results = byId(
      await runChecks(
        CFG,
        fakeFetch({
          "POST https://orders.example/orders/telegram-ops": () =>
            Response.json({ error: "invalid_order" }, { status: 400 }),
        }),
      ),
    );
    expect(results.W2.passed).toBe(false);
  });

  it("fails when CORS allows a foreign origin", async () => {
    const results = byId(
      await runChecks(
        CFG,
        fakeFetch({
          "OPTIONS https://orders.example/orders/telegram-ops": (origin) =>
            new Response(null, {
              status: 204,
              headers: { "access-control-allow-origin": origin },
            }),
        }),
      ),
    );
    expect(results.W5.passed).toBe(false);
  });

  it("fails if an empty order from the real site is ever accepted (200)", async () => {
    const results = byId(
      await runChecks(
        CFG,
        fakeFetch({
          "POST https://orders.example/orders/telegram-ops": () =>
            Response.json({ ok: true }),
        }),
      ),
    );
    expect(results.W6.passed).toBe(false);
  });

  it("W7 and W8 pass when /catalog answers the store and refuses a caller without Origin", async () => {
    const results = byId(await runChecks(CFG, fakeFetch()));
    expect(results.W7.passed).toBe(true);
    expect(results.W8.passed).toBe(true);
  });

  it("W8 fails if /catalog without Origin answers 200 (any caller could read the catalog)", async () => {
    const results = byId(
      await runChecks(
        CFG,
        fakeFetch({
          "GET https://orders.example/catalog": (origin) =>
            Response.json(
              { items: [] },
              origin
                ? { headers: { "access-control-allow-origin": origin } }
                : {},
            ),
        }),
      ),
    );
    expect(results.W8.passed).toBe(false);
    expect(results.W7.passed).toBe(true);
  });

  it("W7 fails if /catalog does not allow the store origin in CORS", async () => {
    const results = byId(
      await runChecks(
        CFG,
        fakeFetch({
          "GET https://orders.example/catalog": (origin) =>
            origin
              ? Response.json({ items: [] })
              : Response.json({ error: "origin_not_allowed" }, { status: 403 }),
        }),
      ),
    );
    expect(results.W7.passed).toBe(false);
  });

  it("W7 fails if the store gets 503 from /catalog (store without Sheet)", async () => {
    const results = byId(
      await runChecks(
        CFG,
        fakeFetch({
          "GET https://orders.example/catalog": (origin) =>
            Response.json(
              { error: "catalog_unavailable" },
              {
                status: 503,
                headers: { "access-control-allow-origin": origin ?? "" },
              },
            ),
        }),
      ),
    );
    expect(results.W7.passed).toBe(false);
  });

  it("a network error is a failed check with the reason, not a crash", async () => {
    const boom = async () => {
      throw new Error("ECONNREFUSED");
    };
    const results = await runChecks(CFG, boom);
    expect(results.every((r) => !r.passed)).toBe(true);
    expect(results[0].detail).toContain("ECONNREFUSED");
  });

  it("skips a group whose URL was not given", async () => {
    const results = await runChecks(
      { orderWorker: CFG.orderWorker, siteOrigin: CFG.siteOrigin },
      fakeFetch(),
    );
    expect(results.every((r) => r.id.startsWith("W"))).toBe(true);
  });

  it("never sends a body that could create a real order", async () => {
    const f = fakeFetch();
    await runChecks(CFG, f);
    const posts = f.calls.filter((c) => c.method === "POST");
    expect(posts.length).toBeGreaterThan(0);
    for (const p of posts) expect(p.body).toBe("{}");
  });
});
