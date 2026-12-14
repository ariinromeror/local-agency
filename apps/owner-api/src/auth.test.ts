import { describe, expect, it, vi } from "vitest";
import { createAuth, requireTimezone, type OwnerContext } from "./auth.js";
import type { OwnerApiEnv } from "./env.js";
import { fakeFetch, jsonResponse, type FakeCall } from "./fake-fetch.js";
import { ApiError } from "./http.js";

const SERVICE_KEY = "k".repeat(32);
const TOKEN = "t".repeat(32);
const env: OwnerApiEnv = {
  SUPABASE_URL: "https://proj.supabase.co/",
  SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
  OWNER_PANEL_ORIGINS: "https://panel.example",
};

const USER = { id: "11111111-1111-4111-8111-111111111111", email: "a@b.co" };
const ROW = {
  tenant_id: "22222222-2222-4222-8222-222222222222",
  name: "Panadería Sol",
  slug: "panaderia-sol",
  currency: "USD",
  timezone: "America/Guayaquil",
  template_id: "restaurante",
  entitlements: { messaging_enabled: true },
};

function req(token: string | null = TOKEN): Request {
  const headers = new Headers();
  if (token !== null) headers.set("authorization", `Bearer ${token}`);
  return new Request("https://owner.example/me", { headers });
}

/** Supabase falso: `user` y `rows` se pueden cambiar por prueba. */
function supabase(opts: { user?: () => Response; rows?: () => Response } = {}) {
  return fakeFetch((call: FakeCall) => {
    if (call.url.endsWith("/auth/v1/user")) {
      return opts.user?.() ?? jsonResponse(USER);
    }
    if (call.url.endsWith("/rest/v1/rpc/owner_memberships")) {
      return opts.rows?.() ?? jsonResponse([ROW]);
    }
    if (call.url.endsWith("/rest/v1/rpc/touch_owner_last_seen")) {
      return jsonResponse(true);
    }
    return jsonResponse({}, 404);
  });
}

const withoutTouch = (calls: FakeCall[]) =>
  calls.filter((c) => !c.url.endsWith("/rpc/touch_owner_last_seen"));

async function failure(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ApiError);
    return e as ApiError;
  }
  throw new Error("expected a rejection");
}

describe("createAuth.resolve", () => {
  it("rejects a request without Authorization (401 unauthorized, no calls)", async () => {
    const { fetchImpl, calls } = supabase();
    const err = await failure(
      createAuth({ fetchImpl }).resolve(req(null), env),
    );
    expect([err.status, err.code]).toEqual([401, "unauthorized"]);
    expect(calls).toHaveLength(0);
  });

  it("rejects a header that is not Bearer (401, no calls)", async () => {
    const { fetchImpl, calls } = supabase();
    const r = new Request("https://owner.example/me", {
      headers: { authorization: `Basic ${TOKEN}` },
    });
    const err = await failure(createAuth({ fetchImpl }).resolve(r, env));
    expect([err.status, err.code]).toEqual([401, "unauthorized"]);
    expect(calls).toHaveLength(0);
  });

  it("returns 401 when Supabase Auth says the token is not valid", async () => {
    const { fetchImpl, calls } = supabase({
      user: () => jsonResponse({ msg: "bad" }, 401),
    });
    const err = await failure(createAuth({ fetchImpl }).resolve(req(), env));
    expect([err.status, err.code]).toEqual([401, "unauthorized"]);
    expect(calls).toHaveLength(1);
  });

  it("asks Auth with the owner's token and the memberships with the service key", async () => {
    const { fetchImpl, calls } = supabase();
    await createAuth({ fetchImpl }).resolve(req(), env);
    expect(calls[0]!.url).toBe("https://proj.supabase.co/auth/v1/user");
    const h0 = new Headers(calls[0]!.init?.headers);
    expect(h0.get("apikey")).toBe(SERVICE_KEY);
    expect(h0.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(calls[1]!.url).toBe(
      "https://proj.supabase.co/rest/v1/rpc/owner_memberships",
    );
    expect(calls[1]!.init?.method).toBe("POST");
    const h1 = new Headers(calls[1]!.init?.headers);
    expect(h1.get("apikey")).toBe(SERVICE_KEY);
    expect(h1.get("authorization")).toBe(`Bearer ${SERVICE_KEY}`);
    expect(JSON.parse(String(calls[1]!.init?.body))).toEqual({
      p_user: USER.id,
    });
  });

  it("builds the owner's context from the single membership", async () => {
    const { fetchImpl } = supabase();
    expect(await createAuth({ fetchImpl }).resolve(req(), env)).toEqual({
      userId: USER.id,
      email: USER.email,
      tenantId: ROW.tenant_id,
      tenantName: ROW.name,
      tenantSlug: ROW.slug,
      currency: "USD",
      timezone: "America/Guayaquil",
      verticalId: "restaurante",
      readOnly: false,
    });
  });

  it("timezone is null when the membership has no timezone", async () => {
    const { timezone: _omit, ...rowWithoutZone } = ROW;
    const { fetchImpl } = supabase({
      rows: () => jsonResponse([rowWithoutZone]),
    });
    const ctx = await createAuth({ fetchImpl }).resolve(req(), env);
    expect(ctx.timezone).toBeNull();
  });

  it("verticalId is null when the business has no rubro", async () => {
    const { template_id: _omit, ...rowWithoutVertical } = ROW;
    const { fetchImpl } = supabase({
      rows: () => jsonResponse([rowWithoutVertical]),
    });
    const ctx = await createAuth({ fetchImpl }).resolve(req(), env);
    expect(ctx.verticalId).toBeNull();
  });

  it("403 account_not_linked when the user has no business", async () => {
    const { fetchImpl } = supabase({ rows: () => jsonResponse([]) });
    const err = await failure(createAuth({ fetchImpl }).resolve(req(), env));
    expect([err.status, err.code]).toEqual([403, "account_not_linked"]);
  });

  it("403 account_multiple_tenants when the user has two businesses", async () => {
    const { fetchImpl } = supabase({
      rows: () => jsonResponse([ROW, { ...ROW, slug: "otro" }]),
    });
    const err = await failure(createAuth({ fetchImpl }).resolve(req(), env));
    expect([err.status, err.code]).toEqual([403, "account_multiple_tenants"]);
  });

  it("readOnly is true when messaging_enabled is false, missing or not true", async () => {
    for (const entitlements of [
      { messaging_enabled: false },
      {},
      { messaging_enabled: "true" },
    ]) {
      const { fetchImpl } = supabase({
        rows: () => jsonResponse([{ ...ROW, entitlements }]),
      });
      const ctx = await createAuth({ fetchImpl }).resolve(req(), env);
      expect(ctx.readOnly).toBe(true);
    }
  });

  it("keeps the answer 60 s per token: 2 calls, then 4 after 61 s", async () => {
    const { fetchImpl, calls } = supabase();
    let t = 1_000_000;
    const auth = createAuth({ fetchImpl, now: () => t });
    await auth.resolve(req(), env);
    t += 30_000;
    await auth.resolve(req(), env);
    expect(withoutTouch(calls)).toHaveLength(2);
    t += 31_000;
    await auth.resolve(req(), env);
    expect(withoutTouch(calls)).toHaveLength(4);
  });

  it("does not share the cache between tokens", async () => {
    const { fetchImpl, calls } = supabase();
    const auth = createAuth({ fetchImpl, now: () => 5 });
    await auth.resolve(req("a".repeat(32)), env);
    await auth.resolve(req("b".repeat(32)), env);
    expect(withoutTouch(calls)).toHaveLength(4);
  });

  it("does not cache a failure", async () => {
    let status = 401;
    const { fetchImpl, calls } = supabase({
      user: () => jsonResponse(status === 200 ? USER : {}, status),
    });
    const auth = createAuth({ fetchImpl, now: () => 5 });
    await failure(auth.resolve(req(), env));
    status = 200;
    await auth.resolve(req(), env);
    expect(withoutTouch(calls)).toHaveLength(3);
  });

  it("503 service_unavailable when fetch throws (network)", async () => {
    const fetchImpl = (async () => {
      throw new TypeError(`fetch failed Bearer ${TOKEN}`);
    }) as typeof fetch;
    const err = await failure(createAuth({ fetchImpl }).resolve(req(), env));
    expect([err.status, err.code]).toEqual([503, "service_unavailable"]);
  });

  it("503 service_unavailable when Auth or the RPC answer 5xx or 429", async () => {
    for (const make of [
      () => supabase({ user: () => jsonResponse({}, 502) }),
      () => supabase({ user: () => jsonResponse({}, 429) }),
      () => supabase({ rows: () => jsonResponse({ code: "40P01" }, 500) }),
    ]) {
      const { fetchImpl } = make();
      const err = await failure(createAuth({ fetchImpl }).resolve(req(), env));
      expect([err.status, err.code]).toEqual([503, "service_unavailable"]);
    }
  });

  it("503 service_unavailable when the Supabase secrets are missing (no calls)", async () => {
    const { fetchImpl, calls } = supabase();
    const err = await failure(
      createAuth({ fetchImpl }).resolve(req(), {
        ...env,
        SUPABASE_URL: "",
      }),
    );
    expect([err.status, err.code]).toEqual([503, "service_unavailable"]);
    expect(calls).toHaveLength(0);
  });

  it("logs only the numeric status when Auth answers a 4xx other than 429 (a bad service key shows up)", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { fetchImpl } = supabase({
      user: () => jsonResponse({ msg: `bad Bearer ${TOKEN}` }, 401),
    });
    const err = await failure(createAuth({ fetchImpl }).resolve(req(), env));
    expect([err.status, err.code]).toEqual([401, "unauthorized"]);
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).toContain("auth_user_status_401");
    expect(logged).not.toContain(TOKEN);
    expect(logged).not.toContain("bad");
    log.mockRestore();
  });
});

describe("createAuth.resolve: última entrada del dueño", () => {
  const touches = (calls: FakeCall[]) =>
    calls.filter((c) => c.url.endsWith("/rpc/touch_owner_last_seen"));

  it("dos peticiones en 10 min → 1 escritura; pasados 61 min → 2", async () => {
    const { fetchImpl, calls } = supabase();
    let t = 1_000_000;
    const auth = createAuth({ fetchImpl, now: () => t });
    await auth.resolve(req(), env);
    t += 10 * 60_000;
    await auth.resolve(req(), env);
    expect(touches(calls)).toHaveLength(1);
    t += 51 * 60_000;
    await auth.resolve(req(), env);
    expect(touches(calls)).toHaveLength(2);
  });

  it("escribe con la llave de servicio, usuario y negocio", async () => {
    const { fetchImpl, calls } = supabase();
    await createAuth({ fetchImpl }).resolve(req(), env);
    const [touch] = touches(calls);
    expect(touch!.init?.method).toBe("POST");
    expect(new Headers(touch!.init?.headers).get("authorization")).toBe(
      `Bearer ${SERVICE_KEY}`,
    );
    expect(JSON.parse(String(touch!.init?.body))).toEqual({
      p_user: USER.id,
      p_tenant: ROW.tenant_id,
    });
  });

  it("si la escritura falla, el dueño entra igual y se reintenta en la siguiente petición", async () => {
    let fail = true;
    const { fetchImpl, calls } = fakeFetch((call) => {
      if (call.url.endsWith("/auth/v1/user")) return jsonResponse(USER);
      if (call.url.endsWith("/rpc/owner_memberships")) {
        return jsonResponse([ROW]);
      }
      return fail ? jsonResponse({}, 500) : jsonResponse(true);
    });
    let t = 1_000_000;
    const auth = createAuth({ fetchImpl, now: () => t });
    const ctx = await auth.resolve(req(), env);
    expect(ctx.tenantId).toBe(ROW.tenant_id);
    fail = false;
    t += 61_000;
    await auth.resolve(req(), env);
    expect(touches(calls)).toHaveLength(2);
  });

  it("no escribe si la sesión no es válida", async () => {
    const { fetchImpl, calls } = supabase({
      user: () => jsonResponse({}, 401),
    });
    await failure(createAuth({ fetchImpl }).resolve(req(), env));
    expect(touches(calls)).toHaveLength(0);
  });
});

describe("requireTimezone", () => {
  const ctx: OwnerContext = {
    userId: USER.id,
    email: USER.email,
    tenantId: ROW.tenant_id,
    tenantName: ROW.name,
    tenantSlug: ROW.slug,
    currency: "USD",
    timezone: "America/Guayaquil",
    readOnly: false,
  };

  it("returns the business timezone", () => {
    expect(requireTimezone(ctx)).toBe("America/Guayaquil");
  });

  it("503 service_unavailable (and a log line) when the business has no timezone", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      requireTimezone({ ...ctx, timezone: null });
      throw new Error("expected a throw");
    } catch (e) {
      expect(e).toBeInstanceOf(ApiError);
      expect([(e as ApiError).status, (e as ApiError).code]).toEqual([
        503,
        "service_unavailable",
      ]);
    }
    expect(spy).toHaveBeenCalledWith("[owner-api]", "owner_timezone_missing");
    spy.mockRestore();
  });
});

describe("createAuth.resolve — sesión comprobada en local (JWKS)", () => {
  const JWKS_URL = "https://proj.supabase.co/auth/v1/.well-known/jwks.json";
  const b64u = (data: ArrayBuffer | string) =>
    btoa(
      String.fromCharCode(
        ...(typeof data === "string"
          ? new TextEncoder().encode(data)
          : new Uint8Array(data)),
      ),
    )
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");

  async function newKey(kid: string) {
    const pair = (await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
    return {
      priv: pair.privateKey,
      jwk: { ...jwk, kid, alg: "ES256", use: "sig" },
    };
  }

  async function sign(
    key: { priv: CryptoKey },
    kid: string,
    claims: Record<string, unknown>,
  ): Promise<string> {
    const head = b64u(JSON.stringify({ alg: "ES256", typ: "JWT", kid }));
    const body = b64u(JSON.stringify(claims));
    const sig = await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      key.priv,
      new TextEncoder().encode(`${head}.${body}`),
    );
    return `${head}.${body}.${b64u(sig)}`;
  }

  const NOW_MS = 1_800_000_000_000;
  const claims = (over: Record<string, unknown> = {}) => ({
    sub: USER.id,
    email: USER.email,
    aud: "authenticated",
    exp: NOW_MS / 1000 + 3600,
    ...over,
  });

  function world(jwkSets: unknown[][]) {
    let n = 0;
    return fakeFetch((call: FakeCall) => {
      if (call.url === JWKS_URL) {
        const keys = jwkSets[Math.min(n, jwkSets.length - 1)]!;
        n++;
        return jsonResponse({ keys });
      }
      if (call.url.endsWith("/rest/v1/rpc/owner_memberships")) {
        return jsonResponse([ROW]);
      }
      if (call.url.endsWith("/rest/v1/rpc/touch_owner_last_seen")) {
        return jsonResponse(true);
      }
      return jsonResponse({ msg: "no debería llamarse" }, 500);
    });
  }

  it("token válido firmado con la clave del JWKS no llama a /auth/v1/user", async () => {
    const k = await newKey("k1");
    const { fetchImpl, calls } = world([[k.jwk]]);
    const token = await sign(k, "k1", claims());
    const ctx = await createAuth({ fetchImpl, now: () => NOW_MS }).resolve(
      req(token),
      env,
    );
    expect(ctx.userId).toBe(USER.id);
    expect(ctx.email).toBe(USER.email);
    expect(calls.some((c) => c.url.endsWith("/auth/v1/user"))).toBe(false);
    // el JWKS es público: no lleva la llave del servicio
    const jw = calls.find((c) => c.url === JWKS_URL)!;
    expect(new Headers(jw.init?.headers).get("apikey")).toBeNull();
  });

  it("token caducado → 401 sin preguntar a Auth", async () => {
    const k = await newKey("k1");
    const { fetchImpl, calls } = world([[k.jwk]]);
    const token = await sign(k, "k1", claims({ exp: NOW_MS / 1000 - 10 }));
    const err = await failure(
      createAuth({ fetchImpl, now: () => NOW_MS }).resolve(req(token), env),
    );
    expect([err.status, err.code]).toEqual([401, "unauthorized"]);
    expect(calls.some((c) => c.url.endsWith("/auth/v1/user"))).toBe(false);
  });

  it("firma de otra clave → 401", async () => {
    const real = await newKey("k1");
    const other = await newKey("k1");
    const { fetchImpl } = world([[real.jwk]]);
    const token = await sign(other, "k1", claims());
    const err = await failure(
      createAuth({ fetchImpl, now: () => NOW_MS }).resolve(req(token), env),
    );
    expect([err.status, err.code]).toEqual([401, "unauthorized"]);
  });

  it("kid desconocido recarga el JWKS una vez", async () => {
    const old = await newKey("k1");
    const fresh = await newKey("k2");
    const { fetchImpl, calls } = world([[old.jwk], [old.jwk, fresh.jwk]]);
    let t = NOW_MS;
    const auth = createAuth({ fetchImpl, now: () => t });
    await auth.resolve(req(await sign(old, "k1", claims())), env);
    t += 61_000; // pasa el minuto mínimo entre recargas
    await auth.resolve(req(await sign(fresh, "k2", claims())), env);
    await auth.resolve(req(await sign(fresh, "k2", claims({ jti: "x" }))), env);
    // lectura inicial + una sola recarga
    expect(calls.filter((c) => c.url === JWKS_URL)).toHaveLength(2);
    expect(calls.some((c) => c.url.endsWith("/auth/v1/user"))).toBe(false);
  });

  it("si el JWKS no responde, no se vuelve a pedir en cada petición (1 vez por minuto)", async () => {
    const k = await newKey("k1");
    const fetchImpl = fakeFetch((call: FakeCall) => {
      if (call.url === JWKS_URL) return jsonResponse({}, 500);
      if (call.url.endsWith("/auth/v1/user")) return jsonResponse(USER);
      if (call.url.endsWith("/rest/v1/rpc/owner_memberships")) {
        return jsonResponse([ROW]);
      }
      return jsonResponse(true);
    });
    let t = NOW_MS;
    const auth = createAuth({ fetchImpl: fetchImpl.fetchImpl, now: () => t });
    await auth.resolve(req(await sign(k, "k1", claims())), env);
    await auth.resolve(req(await sign(k, "k1", claims({ jti: "a" }))), env);
    await auth.resolve(req(await sign(k, "k1", claims({ jti: "b" }))), env);
    expect(fetchImpl.calls.filter((c) => c.url === JWKS_URL)).toHaveLength(1);
    t += 61_000;
    await auth.resolve(req(await sign(k, "k1", claims({ jti: "c" }))), env);
    expect(fetchImpl.calls.filter((c) => c.url === JWKS_URL)).toHaveLength(2);
  });

  it("un token que no es JWT sigue pasando por /auth/v1/user", async () => {
    const { fetchImpl, calls } = supabase();
    await createAuth({ fetchImpl }).resolve(req(), env);
    expect(calls[0]!.url).toBe("https://proj.supabase.co/auth/v1/user");
  });
});
