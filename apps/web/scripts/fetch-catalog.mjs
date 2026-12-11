/**
 * Build-time catalog fetch.
 * El catálogo y los datos de la tienda salen de la base (Supabase), con la clave pública
 * SUPABASE_ANON_KEY y el TENANT_ID del negocio: ningún secreto.
 * On failure: keeps catalog.snapshot.json (la tienda publicada no se rompe).
 *
 * Usage (from apps/web, with env loaded):
 *   node --experimental-strip-types --env-file=../../.env.local ./scripts/fetch-catalog.mjs
 *   node --experimental-strip-types ./scripts/fetch-catalog.mjs --soft
 *
 * --soft: missing env or database errors → keep snapshot, exit 0 (for `astro dev`).
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mapStore } from "../src/lib/map-store.ts";
import {
  fetchPanelCatalog,
  fetchPanelSettings,
  mapPanelProducts,
} from "../src/lib/panel-catalog.ts";

const soft = process.argv.includes("--soft");
const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "..");
const repoRoot = path.resolve(webRoot, "../..");
const snapshotPath = path.join(webRoot, "src/data/catalog.snapshot.json");

/** Local only: fill process.env from repo `.env.local` when vars are unset (Pages injects env). */
function loadEnvLocal() {
  const p = path.join(repoRoot, ".env.local");
  if (!existsSync(p)) return;
  for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const i = t.indexOf("=");
    if (i <= 0) continue;
    const k = t.slice(0, i).trim();
    let v = t.slice(i + 1).trim();
    if (
      (v.startsWith('"') && v.endsWith('"')) ||
      (v.startsWith("'") && v.endsWith("'"))
    ) {
      v = v.slice(1, -1);
    }
    if (process.env[k] == null || process.env[k] === "") process.env[k] = v;
  }
}

loadEnvLocal();

function log(msg) {
  console.log(`[fetch-catalog] ${msg}`);
}

function warn(msg) {
  console.warn(`[fetch-catalog] ${msg}`);
}

function fail(msg) {
  console.error(`[fetch-catalog] ${msg}`);
  process.exit(1);
}

function hasEnv(name) {
  const v = process.env[name];
  return v != null && String(v).trim() !== "";
}

function readSnapshot() {
  if (!existsSync(snapshotPath)) {
    return null;
  }
  return JSON.parse(readFileSync(snapshotPath, "utf8"));
}

function writeSnapshot(snapshot) {
  writeFileSync(snapshotPath, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
}

/**
 * Con TENANT_ID el catálogo sale de la base (productos activos del panel). Los datos de la
 * tienda (nombre, horario…) salen de Ajustes del panel (`panel_store_settings`); si el dueño
 * aún no los guardó, se conserva lo del snapshot anterior. Un fallo conserva la tienda publicada.
 */
async function mainPanel() {
  const existing = readSnapshot();
  const missing = ["SUPABASE_URL", "SUPABASE_ANON_KEY"].filter(
    (n) => !hasEnv(n),
  );
  if (missing.length > 0) {
    fail(`Missing ${missing.join(", ")}`);
  }
  let rows;
  try {
    rows = await fetchPanelCatalog({
      url: process.env.SUPABASE_URL,
      anonKey: process.env.SUPABASE_ANON_KEY,
      tenantId: process.env.TENANT_ID,
    });
  } catch (err) {
    warn(
      `Panel catalog failed: ${err instanceof Error ? err.message : String(err)}`,
    );
    if (existing || soft) process.exit(0);
    fail("Panel catalog failed and no snapshot available");
  }
  const products = mapPanelProducts(rows);
  if (products.length === 0) {
    warn("Panel returned 0 available products; keeping previous snapshot");
    if (existing || soft) process.exit(0);
    fail("Panel returned 0 products and no snapshot exists");
  }

  // Datos de la tienda: primero lo que el dueño guardó en Ajustes del panel.
  let store = existing?.store;
  let settings = null;
  try {
    settings = await fetchPanelSettings({
      url: process.env.SUPABASE_URL,
      anonKey: process.env.SUPABASE_ANON_KEY,
      tenantId: process.env.TENANT_ID,
    });
  } catch (err) {
    warn(
      `Panel settings failed: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (settings && String(settings.nombre_negocio ?? "").trim() !== "") {
    store = mapStore(settings);
  }
  if (!store) fail("No store info (no panel settings and no snapshot)");

  writeSnapshot({
    fetchedAt: new Date().toISOString(),
    source: "panel",
    store,
    products,
  });
  log(`Wrote snapshot: ${products.length} product(s), source=panel`);
}

async function main() {
  if (hasEnv("TENANT_ID")) return mainPanel();
  if (readSnapshot()) {
    warn("No TENANT_ID; keeping the snapshot");
    process.exit(0);
  }
  if (soft) {
    warn("No TENANT_ID, no snapshot and --soft → exit 0");
    process.exit(0);
  }
  fail("No TENANT_ID and no catalog.snapshot.json to fall back to");
}

main().catch((err) => {
  fail(err instanceof Error ? err.message : String(err));
});
