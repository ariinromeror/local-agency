/**
 * Pone las direcciones reales en dist/_headers (en el repo van las de ejemplo).
 * Uso: node ../../ops/fix-dist-headers.mjs   (desde la carpeta de la app)
 * Lee SUPABASE_URL y PUBLIC_OWNER_API_URL del entorno o de .env.local de la raíz.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

function envFile() {
  const p = join(ROOT, ".env.local");
  const out = {};
  if (!existsSync(p)) return out;
  for (const line of readFileSync(p, "utf8").split("\n")) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}

const file = envFile();
const get = (k) => process.env[k] || file[k] || "";
const supabase = get("PUBLIC_SUPABASE_URL") || get("SUPABASE_URL");
const ownerApi =
  get("PUBLIC_OWNER_API_URL") || "https://owner-api.ariin-romeror.workers.dev";

const path = join(process.cwd(), "dist", "_headers");
let text = readFileSync(path, "utf8");
if (!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(supabase)) {
  console.error("Falta la dirección real de Supabase (SUPABASE_URL).");
  process.exit(1);
}
text = text
  .replaceAll("https://abcdefghijklmnopqrst.supabase.co", supabase)
  .replaceAll("https://owner-api.example.workers.dev", ownerApi);
if (/abcdefghijklmnopqrst|\.example\./.test(text)) {
  console.error("Quedan direcciones de ejemplo en dist/_headers.");
  process.exit(1);
}
writeFileSync(path, text);
console.log("dist/_headers: direcciones reales puestas.");
