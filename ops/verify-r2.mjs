#!/usr/bin/env node
/**
 * Comprueba R2 (dominio público y CORS). Uso: node --env-file=.env.local ops/verify-r2.mjs
 * Lee R2_ACCOUNT_ID del entorno (no es secreto, pero tampoco se imprime). Código 1 si algo falla.
 */
import { checkR2 } from "./lib/verify-r2.mjs";

const problems = await checkR2({
  accountId: (process.env.R2_ACCOUNT_ID ?? "").trim(),
});
if (problems.length > 0) {
  for (const p of problems) console.error(`✗ ${p}`);
  process.exit(1);
}
console.log(
  "✓ R2: media.mimbri.com responde con caché inmutable y el CORS deja subir",
);
