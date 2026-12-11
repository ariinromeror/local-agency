/**
 * Local security smoke checks (no network, no secrets printed).
 * Usage: node ops/security-smoke.mjs
 */
import { createHmac } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const failures = [];

function fail(msg) {
  failures.push(msg);
  console.error("FAIL:", msg);
}

function ok(msg) {
  console.info("OK:", msg);
}

function expectedSig(secret, ts, rawBody) {
  return createHmac("sha256", secret)
    .update(`${ts}.${rawBody}`, "utf8")
    .digest("hex");
}

/** Walk apps/web for forbidden server secrets in source (not node_modules). */
function grepWebForSecrets() {
  const webRoot = join(ROOT, "apps", "web");
  const banned = [
    /SUPABASE_SERVICE_ROLE/,
    /SERVICE_ROLE_KEY/,
    /TELEGRAM_BOT_TOKEN/,
    /ORDER_WEBHOOK_HMAC_SECRET/,
  ];
  const hits = [];

  function walk(dir) {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name === "dist" || name === ".astro")
        continue;
      const p = join(dir, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else if (/\.(ts|tsx|js|mjs|astro|json)$/.test(name)) {
        const text = readFileSync(p, "utf8");
        for (const re of banned) {
          if (re.test(text)) hits.push(`${p} ~ ${re}`);
        }
      }
    }
  }
  if (existsSync(webRoot)) walk(webRoot);
  return hits;
}

function checkHmacVectors() {
  const secret = "test-secret-smoke";
  const rawBody = '{"code":"PED-TEST0001"}';
  const ts = Math.floor(Date.now() / 1000);
  const good = expectedSig(secret, ts, rawBody);
  const bad = expectedSig(secret, ts, rawBody + "x");
  if (good === bad) fail("HMAC vectors collide");
  else ok("HMAC good ≠ tampered body");
  const oldTs = ts - 400;
  // Document skew rule: callers must reject |now-ts|>300 (tested in vitest)
  if (Math.abs(Date.now() / 1000 - oldTs) <= 300) fail("skew fixture broken");
  else ok("skew >300s fixture ready for vitest");
}

function main() {
  console.info("security-smoke root=", ROOT);
  const hits = grepWebForSecrets();
  if (hits.length) {
    for (const h of hits) fail(`web secret pattern: ${h}`);
  } else ok("apps/web: no SERVICE_ROLE / bot token / HMAC secret literals");

  checkHmacVectors();

  if (failures.length) {
    console.error(`\n${failures.length} failure(s)`);
    process.exit(1);
  }
  console.info("\nsecurity-smoke: all checks passed");
}

main();
