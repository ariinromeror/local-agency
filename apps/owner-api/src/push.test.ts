import { afterEach, describe, expect, it, vi } from "vitest";
import type { createAuth, OwnerContext } from "./auth.js";
import type { OwnerApiEnv } from "./env.js";
import { fakeFetch } from "./fake-fetch.js";
import { createHandler } from "./index.js";

const ORIGIN = "https://panel.example";
const env: OwnerApiEnv = {
  SUPABASE_URL: "https://proj.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "k".repeat(32),
  OWNER_PANEL_ORIGINS: ORIGIN,
  VAPID_PUBLIC_KEY: "BPublicKeyDeEjemplo",
};
const T = "11111111-1111-4111-8111-111111111111";
const CTX: OwnerContext = {
  userId: "22222222-2222-4222-8222-222222222222",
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

const ENDPOINT = "https://fcm.googleapis.com/fcm/send/abc123";
const KEYS = { p256dh: "B".repeat(87), auth: "a".repeat(22) };

function req(method: string, path: string, body?: unknown): Request {
  return new Request(`https://owner.example${path}`, {
    method,
    headers: { origin: ORIGIN },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function send(
  method: string,
  path: string,
  body?: unknown,
  opts: { ctx?: OwnerContext; env?: OwnerApiEnv; answer?: () => Response } = {},
) {
  const { fetchImpl, calls } = fakeFetch(
    opts.answer ?? (() => new Response(null, { status: 204 })),
  );
  const handle = createHandler({ auth: auth(opts.ctx ?? CTX), fetchImpl });
  return {
    calls,
    res: handle(req(method, path, body), opts.env ?? env),
  };
}

afterEach(() => vi.restoreAllMocks());

describe("GET /push/config", () => {
  it("da la clave pública", async () => {
    const { res } = send("GET", "/push/config");
    const r = await res;
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ publicKey: "BPublicKeyDeEjemplo" });
  });

  it("sin la clave configurada responde 503 push_unavailable", async () => {
    const { VAPID_PUBLIC_KEY: _omit, ...sinClave } = env;
    const { res } = send("GET", "/push/config", undefined, { env: sinClave });
    const r = await res;
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ error: "push_unavailable" });
  });
});

describe("POST /push/subscribe", () => {
  it("guarda con el negocio y el usuario de la sesión, no los del cuerpo", async () => {
    const { res, calls } = send("POST", "/push/subscribe", {
      subscription: { endpoint: ENDPOINT, keys: KEYS },
      platform: "ios",
      tenant_id: "otro",
      user_id: "otro",
    });
    const r = await res;
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain("/rest/v1/rpc/save_push_subscription");
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
      p_tenant_id: T,
      p_user_id: CTX.userId,
      p_endpoint: ENDPOINT,
      p_p256dh: KEYS.p256dh,
      p_auth: KEYS.auth,
      p_platform: "ios",
    });
  });

  it("una plataforma desconocida se guarda como «otra»", async () => {
    const { res, calls } = send("POST", "/push/subscribe", {
      subscription: { endpoint: ENDPOINT, keys: KEYS },
      platform: "xbox",
    });
    expect((await res).status).toBe(200);
    expect(JSON.parse(String(calls[0]!.init?.body)).p_platform).toBe("otra");
  });

  it.each([
    ["endpoint ajeno", { endpoint: "https://evil.example/x", keys: KEYS }],
    [
      "endpoint http",
      { endpoint: "http://fcm.googleapis.com/fcm/send/a", keys: KEYS },
    ],
    [
      "endpoint interno",
      { endpoint: "https://169.254.169.254/latest", keys: KEYS },
    ],
    ["sin keys", { endpoint: ENDPOINT }],
    [
      "p256dh corto",
      { endpoint: ENDPOINT, keys: { p256dh: "abc", auth: KEYS.auth } },
    ],
    [
      "auth con caracteres raros",
      {
        endpoint: ENDPOINT,
        keys: { p256dh: KEYS.p256dh, auth: "a b!".repeat(8) },
      },
    ],
  ])("400 invalid_subscription: %s", async (_name, subscription) => {
    const { res, calls } = send("POST", "/push/subscribe", { subscription });
    const r = await res;
    expect(r.status).toBe(400);
    expect(await r.json()).toEqual({ error: "invalid_subscription" });
    expect(calls).toHaveLength(0);
  });

  it("un cuerpo que no es JSON es 400 invalid_subscription", async () => {
    const { fetchImpl, calls } = fakeFetch(
      () => new Response(null, { status: 204 }),
    );
    const handle = createHandler({ auth: auth(CTX), fetchImpl });
    const r = await handle(
      new Request("https://owner.example/push/subscribe", {
        method: "POST",
        headers: { origin: ORIGIN },
        body: "{no",
      }),
      env,
    );
    expect(r.status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("un negocio en solo lectura sí puede activar avisos", async () => {
    const { res } = send(
      "POST",
      "/push/subscribe",
      { subscription: { endpoint: ENDPOINT, keys: KEYS } },
      { ctx: { ...CTX, readOnly: true } },
    );
    expect((await res).status).toBe(200);
  });

  it("si la base falla responde 503 y no cuenta lo que pasó", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { res } = send(
      "POST",
      "/push/subscribe",
      { subscription: { endpoint: ENDPOINT, keys: KEYS } },
      { answer: () => new Response("boom", { status: 500 }) },
    );
    const r = await res;
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ error: "service_unavailable" });
  });

  it("un cuerpo de más de 4 KB es 413", async () => {
    const { res } = send("POST", "/push/subscribe", {
      subscription: { endpoint: ENDPOINT, keys: KEYS },
      relleno: "x".repeat(5000),
    });
    expect((await res).status).toBe(413);
  });
});

describe("DELETE /push/subscribe", () => {
  it("borra solo del negocio de la sesión y por endpoint", async () => {
    const { res, calls } = send("DELETE", "/push/subscribe", {
      endpoint: ENDPOINT,
      tenant_id: "otro",
    });
    const r = await res;
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.init?.method).toBe("DELETE");
    expect(calls[0]!.url).toContain("/rest/v1/push_subscriptions?");
    expect(calls[0]!.url).toContain(`tenant_id=eq.${T}`);
    expect(calls[0]!.url).toContain(
      `endpoint=eq.${encodeURIComponent(ENDPOINT)}`,
    );
    expect(calls[0]!.url).not.toContain("otro");
  });

  it("sin endpoint válido es 400 y no llama a la base", async () => {
    const { res, calls } = send("DELETE", "/push/subscribe", { endpoint: 5 });
    expect((await res).status).toBe(400);
    expect(calls).toHaveLength(0);
  });

  it("sin sesión no entra", async () => {
    const { ApiError } = await import("./http.js");
    const { fetchImpl, calls } = fakeFetch(
      () => new Response(null, { status: 204 }),
    );
    const handle = createHandler({
      auth: {
        resolve: async () => {
          throw new ApiError("unauthorized", 401);
        },
      },
      fetchImpl,
    });
    const r = await handle(
      req("DELETE", "/push/subscribe", { endpoint: ENDPOINT }),
      env,
    );
    expect(r.status).toBe(401);
    expect(calls).toHaveLength(0);
  });
});
