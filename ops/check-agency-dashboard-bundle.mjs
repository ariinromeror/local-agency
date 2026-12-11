/**
 * Fail if agency-dashboard dist looks like it embedded server secrets.
 * Usage: node ops/check-agency-dashboard-bundle.mjs
 */
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "apps", "agency-dashboard", "dist");

// Avoid matching harmless UI copy like "service role" in error hints.
const FORBIDDEN = [
  /SUPABASE_SERVICE_ROLE_KEY/i,
  /sb_secret_[a-zA-Z0-9_]+/,
  /eyJ[a-zA-Z0-9_-]{20,}\.[a-zA-Z0-9_-]{20,}\.[a-zA-Z0-9_-]{20,}/,
  /CF-Access-Client-Secret/i,
  /CF_ACCESS_CLIENT_SECRET/i,
  /CF-Access-Client-Id/i,
  /CF_ACCESS_CLIENT_ID/i,
];

function walk(dir, files = []) {
  if (!existsSync(dir)) return files;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, files);
    else if (/\.(js|mjs|html|css|json|txt|map)$/i.test(name)) files.push(p);
  }
  return files;
}

if (!existsSync(DIST)) {
  console.error("Missing apps/agency-dashboard/dist — run build first");
  process.exit(1);
}

const files = walk(DIST);
let hits = 0;
for (const file of files) {
  const text = readFileSync(file, "utf8");
  for (const re of FORBIDDEN) {
    if (re.test(text)) {
      console.error(`Forbidden pattern ${re} in ${file}`);
      hits += 1;
    }
  }
}

if (hits > 0) {
  console.error(`Bundle check FAILED (${hits} hit(s))`);
  process.exit(1);
}

console.log(`Bundle check OK (${files.length} files scanned)`);
