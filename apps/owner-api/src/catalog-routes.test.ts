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
const UPDATED = "2026-11-10T22:16:32.123456+00:00";
const BODY = {
  name: "Pan de yuca",
  priceMinor: 250,
  category: "Pan",
  description: "",
  options: {},
  imageUrls: [
    `https://proj.supabase.co/storage/v1/object/public/catalog-photos/${T}/1-a.jpg`,
  ],
  active: true,
};

function req(method: string, path: string, body?: unknown): Request {
  return new Request(`https://owner.example${path}`, {
    method,
    headers: { origin: ORIGIN },
    ...(body === undefined
      ? {}
      : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
}

afterEach(() => vi.restoreAllMocks());

describe("catalog routes", () => {
  it("GET /catalog → { products, updatedAt }", async () => {
    const { fetchImpl } = fakeFetch(() => jsonResponse([]));
    const res = await createHandler({ auth: auth(CTX), fetchImpl })(
      req("GET", "/catalog"),
      env,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ products: [], updatedAt: null });
  });

  it("POST /catalog creates; a tenant_id in the body is ignored (the token decides)", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse({ status: "saved", sku: "PAN-001", updated_at: UPDATED }),
    );
    const res = await createHandler({ auth: auth(CTX), fetchImpl })(
      req("POST", "/catalog", {
        ...BODY,
        tenant_id: "99999999-9999-4999-8999-999999999999",
        tenantId: "x",
      }),
      env,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: "saved",
      sku: "PAN-001",
      updatedAt: UPDATED,
    });
    const sent = JSON.parse(String(calls[0]!.init?.body)) as Record<
      string,
      unknown
    >;
    expect(sent["p_tenant"]).toBe(T);
    expect(JSON.stringify(sent)).not.toContain("9999");
  });

  it("POST /catalog with colors sends them and the photo of each color to the database", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse({ status: "saved", sku: "PAN-001", updated_at: UPDATED }),
    );
    const photo = BODY.imageUrls[0]!;
    const res = await createHandler({ auth: auth(CTX), fetchImpl })(
      req("POST", "/catalog", {
        ...BODY,
        options: { Opciones: ["S"], Colores: ["Negro", "Rojo"] },
        optionStock: { "Negro|S": 3, "Rojo|S": 1 },
        imageColors: { [photo]: "Rojo" },
      }),
      env,
    );
    expect(res.status).toBe(200);
    const sent = JSON.parse(String(calls[0]!.init?.body)) as Record<
      string,
      unknown
    >;
    expect(sent["p_options"]).toEqual({
      Opciones: ["S"],
      Colores: ["Negro", "Rojo"],
    });
    expect(sent["p_image_colors"]).toEqual({ [photo]: "Rojo" });
  });

  it("a color photo that is not one of the photos → 400 invalid_body and NO call", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse({}));
    const res = await createHandler({ auth: auth(CTX), fetchImpl })(
      req("POST", "/catalog", {
        ...BODY,
        options: { Colores: ["Negro"] },
        imageColors: { "https://otra.example/x.jpg": "Negro" },
      }),
      env,
    );
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("an invalid product → 400 with the field in the body", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse({}));
    const res = await createHandler({ auth: auth(CTX), fetchImpl })(
      req("POST", "/catalog", { ...BODY, name: "" }),
      env,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "invalid_product",
      field: "name",
    });
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    expect(calls).toHaveLength(0);
  });

  it("a body that is not JSON → 400 invalid_body", async () => {
    const { fetchImpl } = fakeFetch(() => jsonResponse({}));
    const res = await createHandler({ auth: auth(CTX), fetchImpl })(
      req("POST", "/catalog", "{no"),
      env,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_body" });
  });

  it("PUT /catalog/:sku edits; catalog_changed is 409", async () => {
    let status = "saved";
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse({ status, sku: "PAN-001", updated_at: UPDATED }),
    );
    const handler = createHandler({ auth: auth(CTX), fetchImpl });
    const ok = await handler(
      req("PUT", "/catalog/PAN-001", { ...BODY, expectedUpdatedAt: UPDATED }),
      env,
    );
    expect(ok.status).toBe(200);
    expect(JSON.parse(String(calls[0]!.init?.body))).toMatchObject({
      p_sku: "PAN-001",
      p_expected_updated_at: UPDATED,
    });
    status = "changed";
    const stale = await handler(
      req("PUT", "/catalog/PAN-001", { ...BODY, expectedUpdatedAt: UPDATED }),
      env,
    );
    expect(stale.status).toBe(409);
    expect(await stale.json()).toEqual({ error: "catalog_changed" });
  });

  it("DELETE /catalog/:sku → deleted", async () => {
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse({ status: "deleted", removed_image_urls: [] }),
    );
    const res = await createHandler({ auth: auth(CTX), fetchImpl })(
      req("DELETE", "/catalog/PAN-001"),
      env,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "deleted" });
  });

  it("a malformed sku in the URL → 404 product_not_found and NO call", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse({}));
    const handler = createHandler({ auth: auth(CTX), fetchImpl });
    for (const method of ["PUT", "DELETE"]) {
      const res = await handler(
        req(
          method,
          "/catalog/a%20b",
          method === "PUT"
            ? { ...BODY, expectedUpdatedAt: UPDATED }
            : undefined,
        ),
        env,
      );
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "product_not_found" });
    }
    expect(calls).toHaveLength(0);
  });

  it("a read-only business cannot create, edit or delete (403, no call)", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse({}));
    const handler = createHandler({
      auth: auth({ ...CTX, readOnly: true }),
      fetchImpl,
    });
    const results = [
      await handler(req("POST", "/catalog", BODY), env),
      await handler(
        req("PUT", "/catalog/PAN-001", { ...BODY, expectedUpdatedAt: UPDATED }),
        env,
      ),
      await handler(req("DELETE", "/catalog/PAN-001"), env),
    ];
    for (const res of results) {
      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({ error: "tenant_read_only" });
    }
    expect(calls).toHaveLength(0);
  });

  it("the preflight of the new routes allows PUT and DELETE", async () => {
    const res = await createHandler({ auth: auth(CTX) })(
      req("OPTIONS", "/catalog/PAN-001"),
      env,
    );
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-methods")).toBe(
      "GET, POST, PUT, DELETE, OPTIONS",
    );
  });

  it("without a session the catalog is closed (401)", async () => {
    const { ApiError } = await import("./http.js");
    const closed: Auth = {
      resolve: async () => {
        throw new ApiError("unauthorized", 401);
      },
    };
    const res = await createHandler({ auth: closed })(
      req("GET", "/catalog"),
      env,
    );
    expect(res.status).toBe(401);
  });
});
