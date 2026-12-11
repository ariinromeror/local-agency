/**
 * Genera el par de llaves VAPID de los avisos al celular (B6) SIN imprimir la privada.
 *
 *   node ops/vapid-keys.mjs
 *
 * Escribe `~/.vapid-b6/private.b64` y `public.txt` (solo tú los lees), e imprime la clave pública y
 * los comandos `wrangler secret put` para subir cada una a su Worker. Se niega a correr si las llaves
 * ya existen: cambiarlas deja sin avisos a todos los aparatos suscritos.
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { instructions, makeVapidKeys, saveVapidKeys } from "./lib/vapid.mjs";

const dir = join(homedir(), ".vapid-b6");
try {
  const keys = await makeVapidKeys();
  saveVapidKeys(dir, keys);
  console.log(instructions(dir, keys.publicKey));
} catch (err) {
  console.error(
    err instanceof Error ? err.message : "No se pudieron crear las llaves.",
  );
  process.exit(1);
}
