import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgencyApiEnv } from "./env.js";
import { fakeEnv } from "./fake-supabase.js";
import { ApiError } from "./http-errors.js";
import worker from "./index.js";
import {
  getOwnerAccess,
  linkOwner,
  parseOwnerEmail,
  replaceOwner,
} from "./owner-access.js";

const TENANT = "11111111-1111-4111-8111-111111111111";
const PANEL = "https://panel-negocios.pages.dev";
const env: AgencyApiEnv = { ...fakeEnv, OWNER_PANEL_URL: PANEL };

type Call = { method: string; target: string; body: unknown };

type StubOpts = {
  /** What POST /auth/v1/admin/users answers. */
  userAnswer?: { status: number; body: unknown };
  /** What rpc/link_tenant_owner answers. */
  linkAnswer?: { status: number; body: unknown };
  /** What rpc/replace_tenant_owner answers. */
  replaceAnswer?: { status: number; body: unknown };
  /** What rpc/tenant_owner_email answers (a JSON string or null). */
  ownerEmail?: string | null;
};

/** Fake Supabase: the Auth admin endpoint and the two owner RPCs. */
function stubSupabase(opts: StubOpts = {}) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = new URL(String(url));
      calls.push({
        method: init?.method ?? "GET",
        target: u.pathname + u.search,
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      if (u.pathname === "/auth/v1/admin/users") {
        const a = opts.userAnswer ?? { status: 200, body: { id: "u1" } };
        return Response.json(a.body, { status: a.status });
      }
      if (u.pathname === "/rest/v1/rpc/link_tenant_owner") {
        const a = opts.linkAnswer ?? { status: 200, body: "linked" };
        return Response.json(a.body, { status: a.status });
      }
      if (u.pathname === "/rest/v1/rpc/replace_tenant_owner") {
        const a = opts.replaceAnswer ?? { status: 200, body: "replaced" };
        return Response.json(a.body, { status: a.status });
      }
      if (u.pathname === "/rest/v1/rpc/tenant_owner_email") {
        return Response.json(opts.ownerEmail ?? null, { status: 200 });
      }
      return new Response("unexpected call", { status: 500 });
    }),
  );
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("parseOwnerEmail", () => {
  it("trims and lower-cases", () => {
    expect(parseOwnerEmail({ email: "  Ana@Gmail.COM " })).toBe(
      "ana@gmail.com",
    );
  });

  it.each([
    ["no email field", {}],
    ["not a string", { email: 5 }],
    ["empty", { email: "   " }],
    ["no at sign", { email: "ana" }],
    ["no dot in the domain", { email: "ana@gmail" }],
    ["two at signs", { email: "a@b@c.com" }],
    ["inner space", { email: "an a@gmail.com" }],
    ["longer than 254", { email: `${"a".repeat(250)}@x.co` }],
  ])("rejects %s with 400 invalid_owner_email", (_name, body) => {
    expect(() => parseOwnerEmail(body)).toThrow(
      expect.objectContaining({ code: "invalid_owner_email", status: 400 }),
    );
  });

  it("rejects a body that is not an object", () => {
    expect(() => parseOwnerEmail(null)).toThrow(ApiError);
  });
});

describe("linkOwner", () => {
  it("sends the same normalised email to the user creation and to the RPC", async () => {
    const calls = stubSupabase();

    const out = await linkOwner(
      env,
      TENANT,
      parseOwnerEmail({ email: "  Ana@Gmail.COM " }),
    );

    expect(out).toEqual({
      email: "ana@gmail.com",
      status: "linked",
      panel_url: PANEL,
    });
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual({
      method: "POST",
      target: "/auth/v1/admin/users",
      body: { email: "ana@gmail.com", email_confirm: true },
    });
    expect(calls[1]).toEqual({
      method: "POST",
      target: "/rest/v1/rpc/link_tenant_owner",
      body: { p_tenant: TENANT, p_email: "ana@gmail.com" },
    });
  });

  it("goes on to the RPC when the user already exists (422 email_exists)", async () => {
    const calls = stubSupabase({
      userAnswer: {
        status: 422,
        body: { code: 422, error_code: "email_exists", msg: "registered" },
      },
      linkAnswer: { status: 200, body: "already_linked" },
    });

    const out = await linkOwner(env, TENANT, "ana@gmail.com");

    expect(out.status).toBe("already_linked");
    expect(calls.map((c) => c.target)).toEqual([
      "/auth/v1/admin/users",
      "/rest/v1/rpc/link_tenant_owner",
    ]);
  });

  it("answers 409 owner_email_in_use when the email belongs to another business", async () => {
    stubSupabase({
      linkAnswer: {
        status: 400,
        body: {
          code: "P0001",
          message: "link_tenant_owner: email in use",
        },
      },
    });

    await expect(linkOwner(env, TENANT, "ana@gmail.com")).rejects.toMatchObject(
      { code: "owner_email_in_use", status: 409 },
    );
  });

  it("answers 404 tenant_not_found when the business does not exist", async () => {
    stubSupabase({
      linkAnswer: {
        status: 400,
        body: { code: "P0001", message: "link_tenant_owner: tenant not found" },
      },
    });

    await expect(linkOwner(env, TENANT, "ana@gmail.com")).rejects.toMatchObject(
      { code: "tenant_not_found", status: 404 },
    );
  });

  it("does not describe other user-creation failures and never reaches the RPC", async () => {
    const calls = stubSupabase({
      userAnswer: {
        status: 500,
        body: { msg: "db exploded for ana@gmail.com" },
      },
    });

    const err = await linkOwner(env, TENANT, "ana@gmail.com").catch(
      (e: unknown) => e,
    );

    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(ApiError);
    expect(String((err as Error).message)).not.toContain("ana@gmail.com");
    expect(calls).toHaveLength(1);
  });

  it("does not describe other RPC failures", async () => {
    stubSupabase({
      linkAnswer: { status: 500, body: { message: "boom" } },
    });

    const err = await linkOwner(env, TENANT, "ana@gmail.com").catch(
      (e: unknown) => e,
    );

    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(ApiError);
  });

  it("fails with a config error when OWNER_PANEL_URL is missing", async () => {
    stubSupabase();
    await expect(
      linkOwner({ ...fakeEnv }, TENANT, "ana@gmail.com"),
    ).rejects.toMatchObject({ code: "config_owner_panel_url", status: 500 });
  });
});

describe("replaceOwner", () => {
  it("creates the Auth user and sends the same email to replace_tenant_owner", async () => {
    const calls = stubSupabase();

    const out = await replaceOwner(env, TENANT, "ana@gmail.com");

    expect(out).toEqual({
      email: "ana@gmail.com",
      status: "replaced",
      panel_url: PANEL,
    });
    expect(calls).toEqual([
      {
        method: "POST",
        target: "/auth/v1/admin/users",
        body: { email: "ana@gmail.com", email_confirm: true },
      },
      {
        method: "POST",
        target: "/rest/v1/rpc/replace_tenant_owner",
        body: { p_tenant: TENANT, p_email: "ana@gmail.com" },
      },
    ]);
  });

  it("goes on to the RPC when the user already exists (422 email_exists)", async () => {
    const calls = stubSupabase({
      userAnswer: {
        status: 422,
        body: { code: 422, error_code: "email_exists", msg: "registered" },
      },
      replaceAnswer: { status: 200, body: "linked" },
    });

    const out = await replaceOwner(env, TENANT, "ana@gmail.com");

    expect(out.status).toBe("linked");
    expect(calls).toHaveLength(2);
  });

  it("answers 409 owner_email_in_use when the email belongs to another business", async () => {
    stubSupabase({
      replaceAnswer: {
        status: 400,
        body: { message: "replace_tenant_owner: email in use" },
      },
    });

    await expect(
      replaceOwner(env, TENANT, "ana@gmail.com"),
    ).rejects.toMatchObject({ code: "owner_email_in_use", status: 409 });
  });

  it("answers 404 tenant_not_found when the business does not exist", async () => {
    stubSupabase({
      replaceAnswer: {
        status: 400,
        body: { message: "replace_tenant_owner: tenant not found" },
      },
    });

    await expect(
      replaceOwner(env, TENANT, "ana@gmail.com"),
    ).rejects.toMatchObject({ code: "tenant_not_found", status: 404 });
  });

  it("never reaches the RPC when the user creation fails", async () => {
    const calls = stubSupabase({
      userAnswer: { status: 500, body: { msg: "boom ana@gmail.com" } },
    });

    const err = await replaceOwner(env, TENANT, "ana@gmail.com").catch(
      (e: unknown) => e,
    );

    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(ApiError);
    expect(String((err as Error).message)).not.toContain("ana@gmail.com");
    expect(calls).toHaveLength(1);
  });

  it("rejects a status it does not know", async () => {
    stubSupabase({ replaceAnswer: { status: 200, body: "weird" } });
    await expect(replaceOwner(env, TENANT, "ana@gmail.com")).rejects.toThrow(
      "unknown status",
    );
  });
});

describe("getOwnerAccess", () => {
  it("answers email null and the panel address when there is no owner", async () => {
    stubSupabase({ ownerEmail: null });
    expect(await getOwnerAccess(env, TENANT)).toEqual({
      email: null,
      panel_url: PANEL,
    });
  });

  it("answers the owner email when there is one", async () => {
    const calls = stubSupabase({ ownerEmail: "ana@gmail.com" });
    expect(await getOwnerAccess(env, TENANT)).toEqual({
      email: "ana@gmail.com",
      panel_url: PANEL,
    });
    expect(calls[0]).toEqual({
      method: "POST",
      target: "/rest/v1/rpc/tenant_owner_email",
      body: { p_tenant: TENANT },
    });
  });
});

describe("routes /tenants/:id/owner", () => {
  const ORIGIN = "https://crm-agencia.pages.dev";
  const routeEnv: AgencyApiEnv = {
    ...env,
    AGENCY_API_AUTH_MODE: "origin-only",
    AGENCY_DASHBOARD_ORIGINS: ORIGIN,
  };
  const call = (method: string, body?: unknown) =>
    worker.fetch(
      new Request(`https://api.example/tenants/${TENANT}/owner`, {
        method,
        headers: { "content-type": "application/json", origin: ORIGIN },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      routeEnv,
    );

  it("GET answers the owner access", async () => {
    stubSupabase({ ownerEmail: "ana@gmail.com" });
    const res = await call("GET");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      email: "ana@gmail.com",
      panel_url: PANEL,
    });
  });

  it("POST with a wrong email answers 400 and never calls Supabase", async () => {
    stubSupabase();
    const res = await call("POST", { email: "ana" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_owner_email" });
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it("POST links the owner", async () => {
    stubSupabase();
    const res = await call("POST", { email: "Ana@Gmail.com" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      email: "ana@gmail.com",
      status: "linked",
      panel_url: PANEL,
    });
  });

  it("POST answers 409 owner_email_in_use", async () => {
    stubSupabase({
      linkAnswer: {
        status: 400,
        body: { message: "link_tenant_owner: email in use" },
      },
    });
    const res = await call("POST", { email: "ana@gmail.com" });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "owner_email_in_use" });
  });

  it("PATCH with a wrong email answers 400 and never calls Supabase", async () => {
    stubSupabase();
    const res = await call("PATCH", { email: "ana" });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_owner_email" });
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it("PATCH replaces the owner", async () => {
    stubSupabase();
    const res = await call("PATCH", { email: "Beto@Gmail.com" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      email: "beto@gmail.com",
      status: "replaced",
      panel_url: PANEL,
    });
  });

  it("PATCH answers 409 owner_email_in_use", async () => {
    stubSupabase({
      replaceAnswer: {
        status: 400,
        body: { message: "replace_tenant_owner: email in use" },
      },
    });
    const res = await call("PATCH", { email: "ana@gmail.com" });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "owner_email_in_use" });
  });
});
