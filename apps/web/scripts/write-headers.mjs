/**
 * Post-build step (audit S-05): writes dist/_headers with the security headers and a
 * Content-Security-Policy generated from the same PUBLIC_* variables the site was built with,
 * and fails the build if any page still has an executable INLINE script (the policy blocks
 * those, so the page would silently stop working in the browser).
 *
 * Usage (from apps/web, after `astro build`):
 *   node --experimental-strip-types ./scripts/write-headers.mjs
 */

import {
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildHeadersFile, findInlineScripts } from "../src/lib/csp.ts";
import { applyPreviewEnv } from "../src/data/preview-build.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(here, "..");
const repoRoot = path.resolve(webRoot, "../..");
const dist = path.join(webRoot, "dist");

/** Local builds: fill process.env from the repo's `.env.local` when a variable is unset. */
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

function htmlFiles(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...htmlFiles(full));
    else if (name.endsWith(".html")) out.push(full);
  }
  return out;
}

if (!existsSync(dist)) {
  console.error("[write-headers] dist/ not found: run `astro build` first");
  process.exit(1);
}

// Vista previa (`pnpm build:preview`): no se lee `.env.local` y se vacían las direcciones de
// servicios reales, así el CSP solo permite la propia página. Si no, `.env.local` como siempre.
const preview = applyPreviewEnv();
if (!preview) loadEnvLocal();

let failed = false;
for (const file of htmlFiles(dist)) {
  const inline = findInlineScripts(readFileSync(file, "utf8"));
  if (inline.length > 0) {
    failed = true;
    console.error(
      `[write-headers] ${path.relative(dist, file)}: ${inline.length} inline script(s), blocked by the CSP: ${JSON.stringify(inline[0])}`,
    );
  }
}
if (failed) {
  console.error(
    "[write-headers] Keep scripts external (vite.build.assetsInlineLimit = 0 in astro.config.mjs, no `is:inline`).",
  );
  process.exit(1);
}

const input = {
  orderSubmitUrl: process.env.PUBLIC_ORDER_SUBMIT_URL,
  catalogUrl: process.env.PUBLIC_CATALOG_URL,
  analyticsUrl: process.env.PUBLIC_ANALYTICS_URL,
  turnstileSiteKey: process.env.PUBLIC_TURNSTILE_SITE_KEY,
};
// Build de vista previa: la enmarca solo el CRM y lleva noindex.
writeFileSync(
  path.join(dist, "_headers"),
  buildHeadersFile(input, { preview }),
  "utf8",
);
console.log(
  `[write-headers] dist/_headers written (preview=${preview ? "yes" : "no"}, order=${input.orderSubmitUrl ? "yes" : "no"}, catalog=${input.catalogUrl ? "yes" : "no"}, analytics=${input.analyticsUrl ? "yes" : "no"}, turnstile=${input.turnstileSiteKey ? "yes" : "no"})`,
);
