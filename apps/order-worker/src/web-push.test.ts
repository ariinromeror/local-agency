import { beforeAll, describe, expect, it } from "vitest";
import { descifrar } from "./test-helpers/descifrar.js";
import { sendPush, type PushPayload, type PushTarget } from "./web-push.js";

const SUBJECT = "https://panel.mimbri.com";
const ENDPOINT = "https://web.push.apple.com/QW-prueba";
const payload: PushPayload = {
  title: "Nuevo pedido PED-ABCD1234",
  body: "Horno del Barrio",
  url: "/pedidos#PED-ABCD1234",
  code: "PED-ABCD1234",
};

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function unb64url(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

let vapid: CryptoKeyPair;
let vapidPrivB64: string;
let vapidPubRaw: Uint8Array;
let receptor: CryptoKeyPair;
let auth: Uint8Array;
let target: PushTarget;

beforeAll(async () => {
  vapid = (await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const jwk = await crypto.subtle.exportKey("jwk", vapid.privateKey);
  jwk.alg = "ES256";
  vapidPrivB64 = btoa(JSON.stringify(jwk));
  vapidPubRaw = new Uint8Array(
    await crypto.subtle.exportKey("raw", vapid.publicKey),
  );
  receptor = (await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  )) as CryptoKeyPair;
  auth = crypto.getRandomValues(new Uint8Array(16));
  target = {
    id: "sub-1",
    endpoint: ENDPOINT,
    p256dh: b64url(
      new Uint8Array(await crypto.subtle.exportKey("raw", receptor.publicKey)),
    ),
    auth: b64url(auth),
  };
});

type Capturada = { url: string; init: RequestInit };
function fetchFalso(status: number) {
  const capturadas: Capturada[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    capturadas.push({ url, init });
    return new Response("", { status });
  }) as unknown as typeof fetch;
  return { fetchImpl, capturadas };
}
const entrada = (fetchImpl: typeof fetch, over: Partial<PushTarget> = {}) => ({
  target: { ...target, ...over },
  payload,
  privateKeyB64: vapidPrivB64,
  subject: SUBJECT,
  fetchImpl,
});

describe("sendPush", () => {
  it("cifra el aviso para el receptor (aes128gcm)", async () => {
    const { fetchImpl, capturadas } = fetchFalso(201);
    await sendPush(entrada(fetchImpl));
    const texto = await descifrar(
      capturadas[0]!.init.body as ArrayBuffer,
      receptor,
      auth,
    );
    expect(texto).toBe(JSON.stringify(payload));
  });

  it("cabeceras: TTL 3600, urgencia alta y clave VAPID pública", async () => {
    const { fetchImpl, capturadas } = fetchFalso(201);
    await sendPush(entrada(fetchImpl));
    const h = new Headers(capturadas[0]!.init.headers);
    expect(capturadas[0]!.url).toBe(ENDPOINT);
    expect(h.get("content-encoding")).toBe("aes128gcm");
    expect(h.get("ttl")).toBe("3600");
    expect(h.get("urgency")).toBe("high");
    const m = /^vapid t=([^,]+), k=(\S+)$/.exec(h.get("authorization") ?? "");
    expect(m).not.toBeNull();
    expect(m![2]).toBe(b64url(vapidPubRaw));
  });

  it("la firma VAPID es válida y su contacto es el pedido", async () => {
    const { fetchImpl, capturadas } = fetchFalso(201);
    await sendPush(entrada(fetchImpl));
    const h = new Headers(capturadas[0]!.init.headers);
    const jwt = /t=([^,]+),/.exec(h.get("authorization")!)![1]!;
    const [cab, cuerpo, firma] = jwt.split(".") as [string, string, string];
    const claims = JSON.parse(new TextDecoder().decode(unb64url(cuerpo)));
    expect(claims.aud).toBe("https://web.push.apple.com");
    expect(claims.sub).toBe(SUBJECT);
    const ok = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      vapid.publicKey,
      unb64url(firma),
      new TextEncoder().encode(`${cab}.${cuerpo}`),
    );
    expect(ok).toBe(true);
  });

  it("201 da ok", async () => {
    const { fetchImpl } = fetchFalso(201);
    expect(await sendPush(entrada(fetchImpl))).toEqual({
      id: "sub-1",
      ok: true,
      status: 201,
      gone: false,
    });
  });

  it.each([404, 410])("%i marca gone", async (status) => {
    const { fetchImpl } = fetchFalso(status);
    expect(await sendPush(entrada(fetchImpl))).toEqual({
      id: "sub-1",
      ok: false,
      status,
      gone: true,
    });
  });

  it("500 falla pero no es gone", async () => {
    const { fetchImpl } = fetchFalso(500);
    expect(await sendPush(entrada(fetchImpl))).toMatchObject({
      ok: false,
      status: 500,
      gone: false,
    });
  });

  it("un error de red no lanza y da status 0", async () => {
    const fetchImpl = (async () => {
      throw new Error("sin red");
    }) as unknown as typeof fetch;
    expect(await sendPush(entrada(fetchImpl))).toEqual({
      id: "sub-1",
      ok: false,
      status: 0,
      gone: false,
    });
  });

  it("una clave privada rota no lanza", async () => {
    const { fetchImpl } = fetchFalso(201);
    const r = await sendPush({ ...entrada(fetchImpl), privateKeyB64: "no" });
    expect(r).toMatchObject({ ok: false, status: 0, gone: false });
  });

  it("no sigue redirecciones (el servicio de push no debe llevar el aviso a otra dirección)", async () => {
    const { fetchImpl, capturadas } = fetchFalso(302);
    const r = await sendPush(entrada(fetchImpl));
    expect(capturadas[0]!.init.redirect).toBe("manual");
    expect(r).toMatchObject({ ok: false, status: 302, gone: false });
  });

  it("un endpoint ajeno no se llama nunca", async () => {
    const { fetchImpl, capturadas } = fetchFalso(201);
    const r = await sendPush(
      entrada(fetchImpl, { endpoint: "https://evil.example/x" }),
    );
    expect(capturadas).toHaveLength(0);
    expect(r).toMatchObject({ ok: false, status: 0, gone: false });
  });
});
