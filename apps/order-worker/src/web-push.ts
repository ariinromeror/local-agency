import { buildPushPayload } from "@block65/webcrypto-web-push";
import { isPushEndpoint } from "@local-saas-engine/core/push-endpoint";

/** Un aparato del dueño (una fila de `push_subscriptions`). */
export type PushTarget = {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
};

/** El aviso que muestra `sw.js` en el panel. Sin datos personales. */
export type PushPayload = {
  title: string;
  body: string;
  url: string;
  code: string;
  /** Pedidos nuevos del negocio: el número del ícono. Falta si no se pudo contar. */
  count?: number;
};

/** `gone` = el servicio de push dice que el aparato ya no existe (404 o 410). */
export type PushOutcome = {
  id: string;
  ok: boolean;
  status: number;
  gone: boolean;
};

const SEND_TIMEOUT_MS = 5000;

function b64urlFromBytes(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function bytesFromB64url(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

/** El secreto guarda el JWK privado en base64; la librería quiere la pública (65 bytes) y la `d` en base64url. */
function vapidKeys(privateKeyB64: string): {
  publicKey: string;
  privateKey: string;
} {
  const jwk = JSON.parse(atob(privateKeyB64)) as JsonWebKey;
  const pub = new Uint8Array(65);
  pub[0] = 4;
  pub.set(bytesFromB64url(jwk.x as string), 1);
  pub.set(bytesFromB64url(jwk.y as string), 33);
  return { publicKey: b64urlFromBytes(pub), privateKey: jwk.d as string };
}

/**
 * Manda un aviso a un aparato: firma VAPID, cifrado `aes128gcm`, TTL de 1 h y urgencia alta (lo que
 * Apple y Google aceptaron en la prueba B1). Nunca lanza: todo fallo es un resultado.
 */
export async function sendPush(input: {
  target: PushTarget;
  payload: PushPayload;
  privateKeyB64: string;
  subject: string;
  fetchImpl?: typeof fetch;
}): Promise<PushOutcome> {
  const { target } = input;
  const failed = (status: number): PushOutcome => ({
    id: target.id,
    ok: false,
    status,
    gone: status === 404 || status === 410,
  });
  // La dirección la eligió el navegador del dueño: aquí se vuelve a comprobar antes de llamarla.
  if (!isPushEndpoint(target.endpoint)) return failed(0);
  const doFetch = input.fetchImpl ?? fetch;
  try {
    const request = await buildPushPayload(
      { data: input.payload, options: { ttl: 3600, urgency: "high" } },
      {
        endpoint: target.endpoint,
        keys: { p256dh: target.p256dh, auth: target.auth },
        expirationTime: null,
      },
      { subject: input.subject, ...vapidKeys(input.privateKeyB64) },
    );
    const res = await doFetch(target.endpoint, {
      method: "POST",
      headers: request.headers,
      body: request.body,
      redirect: "manual",
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
    if (res.status >= 200 && res.status < 300) {
      return { id: target.id, ok: true, status: res.status, gone: false };
    }
    return failed(res.status);
  } catch {
    return failed(0);
  }
}
