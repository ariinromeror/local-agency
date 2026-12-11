import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Par de llaves VAPID para los avisos al celular. La privada es el JWK en base64 (como la espera el
 * order-worker); la pública son los 65 bytes (0x04 + x + y) en base64url (como la pide `subscribe`).
 */
export async function makeVapidKeys() {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  jwk.alg = "ES256";
  const raw = new Uint8Array(
    await crypto.subtle.exportKey("raw", pair.publicKey),
  );
  return {
    privateKeyB64: Buffer.from(JSON.stringify(jwk)).toString("base64"),
    publicKey: Buffer.from(raw).toString("base64url"),
  };
}

/**
 * Guarda las llaves en `dir` (700) como `private.b64` y `public.txt` (600). Se niega a pisar unas que
 * ya existen: con otras llaves, todos los aparatos ya suscritos dejarían de recibir avisos.
 */
export function saveVapidKeys(dir, keys) {
  const privateFile = join(dir, "private.b64");
  const publicFile = join(dir, "public.txt");
  if (existsSync(privateFile) || existsSync(publicFile)) {
    throw new Error(
      `Las llaves ya existen en ${dir}. No se pisan: cambiarlas deja sin avisos a todos los aparatos suscritos.`,
    );
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  writeFileSync(privateFile, keys.privateKeyB64, { mode: 0o600 });
  writeFileSync(publicFile, keys.publicKey, { mode: 0o600 });
  return { privateFile, publicFile };
}

/** Lo que se le imprime a quien corre el script: la pública y los comandos. Nunca la privada. */
export function instructions(dir, publicKey) {
  return [
    "Llaves creadas. La clave pública (se puede ver y compartir):",
    "",
    publicKey,
    "",
    "Ahora pega estos comandos uno por uno (cada uno pide entrar a Cloudflare si hace falta):",
    "",
    `pnpm --filter @local-saas-engine/order-worker exec wrangler secret put VAPID_PRIVATE_KEY < ${dir}/private.b64`,
    `pnpm --filter @local-saas-engine/owner-api exec wrangler secret put VAPID_PUBLIC_KEY < ${dir}/public.txt`,
    "",
    "Cuando los dos digan «Success», borra la privada de tu equipo:",
    "",
    `shred -u ${dir}/private.b64`,
    "",
    "La clave privada nunca se pega en el chat ni se sube al repositorio.",
  ].join("\n");
}
