import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequest } from "../../functions/api/[[path]]";

const TEAM = "equipo.cloudflareaccess.com";
const AUD = "aud-del-crm";
const baseEnv = {
  AGENCY_API_ORIGIN: "https://agency-api.example.workers.dev",
  CF_ACCESS_CLIENT_ID: "id",
  CF_ACCESS_CLIENT_SECRET: "secret",
};

function call(
  method: string,
  headers: Record<string, string>,
  env: Record<string, string> = baseEnv,
): Promise<Response> {
  return onRequest({
    request: new Request("https://crm.example.pages.dev/api/tenants", {
      method,
      headers,
      body: method === "GET" ? undefined : "{}",
    }),
    env: env as never,
    params: { path: ["tenants"] },
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("proxy del CRM: anti-CSRF", () => {
  it.each([
    ["sin Origin", {}],
    ["de otra web", { Origin: "https://malo.example.com" }],
    ["Sec-Fetch-Site cruzado", { "Sec-Fetch-Site": "cross-site" }],
  ])("rechaza un POST %s", async (_name, headers) => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await call("POST", headers);
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("acepta un POST de la misma web", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 200 })),
    );
    const res = await call("POST", { Origin: "https://crm.example.pages.dev" });
    expect(res.status).toBe(200);
  });

  it("acepta Sec-Fetch-Site same-origin sin Origin", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 200 })),
    );
    const res = await call("POST", { "Sec-Fetch-Site": "same-origin" });
    expect(res.status).toBe(200);
  });
});

async function signedToken(
  claims: Record<string, unknown>,
  keys: CryptoKeyPair,
  kid = "k1",
): Promise<string> {
  const enc = (o: unknown) =>
    Buffer.from(JSON.stringify(o)).toString("base64url");
  const head = enc({ alg: "RS256", kid });
  const body = enc(claims);
  const sig = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    keys.privateKey,
    new TextEncoder().encode(`${head}.${body}`),
  );
  return `${head}.${body}.${Buffer.from(sig).toString("base64url")}`;
}

describe("proxy del CRM: login de Access", () => {
  const env = { ...baseEnv, CF_ACCESS_TEAM_DOMAIN: TEAM, CF_ACCESS_AUD: AUD };
  const good = () => ({
    aud: [AUD],
    iss: `https://${TEAM}`,
    exp: Math.floor(Date.now() / 1000) + 600,
  });

  async function setup() {
    const keys = (await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    const jwk = {
      ...(await crypto.subtle.exportKey("jwk", keys.publicKey)),
      kid: "k1",
    };
    const fetchMock = vi.fn(async (url: string) =>
      String(url).includes("/cdn-cgi/access/certs")
        ? new Response(JSON.stringify({ keys: [jwk] }), { status: 200 })
        : new Response("{}", { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    return { keys, fetchMock };
  }

  it("sin JWT responde 401 y no llama a agency-api", async () => {
    const { fetchMock } = await setup();
    const res = await call("GET", {}, env);
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("deja pasar un JWT bien firmado de esta aplicación", async () => {
    const { keys } = await setup();
    const token = await signedToken(good(), keys);
    const res = await call("GET", { "Cf-Access-Jwt-Assertion": token }, env);
    expect(res.status).toBe(200);
  });

  it.each([
    ["aud de otra aplicación", () => ({ ...good(), aud: ["otra"] })],
    [
      "emisor distinto",
      () => ({ ...good(), iss: "https://otro.cloudflareaccess.com" }),
    ],
    ["caducado", () => ({ ...good(), exp: Math.floor(Date.now() / 1000) - 5 })],
  ])("rechaza un JWT con %s", async (_n, claims) => {
    const { keys } = await setup();
    const token = await signedToken(claims(), keys);
    const res = await call("GET", { "Cf-Access-Jwt-Assertion": token }, env);
    expect(res.status).toBe(401);
  });

  it("rechaza un JWT firmado con otra llave", async () => {
    const { keys } = await setup();
    const other = (await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"],
    )) as CryptoKeyPair;
    void keys;
    const token = await signedToken(good(), other);
    const res = await call("GET", { "Cf-Access-Jwt-Assertion": token }, env);
    expect(res.status).toBe(401);
  });

  it("con la verificación a medias configurada, cierra", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 200 })),
    );
    const res = await call("GET", {}, { ...baseEnv, CF_ACCESS_AUD: AUD });
    expect(res.status).toBe(401);
  });
});
