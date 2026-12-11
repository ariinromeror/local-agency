/**
 * Runs every SQL test in supabase/tests/*.sql and fails (exit code 1) if any test row has
 * `passed` other than true, any file raises an error, or any file returns no test rows.
 * Used by CI (job `db-tests`, audit DB-07) and handy locally.
 *
 * Usage:
 *   SUPABASE_DB_URL=postgres://postgres:postgres@localhost:5432/postgres \
 *     node ops/run-sql-tests.mjs --bootstrap
 *   node --env-file=.env.local ops/run-sql-tests.mjs         (real project: migrations already applied)
 *
 * --bootstrap: the database must be EMPTY. Makes it look like Supabase (supabase/tests/ci/
 *   bootstrap.sql: roles, auth, simulated pg_cron), applies every migration in order, the seed and
 *   supabase/tests/ci/after-seed.sql. It never runs against a database that already has an `auth`
 *   schema, so it cannot touch a real project by mistake.
 */

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { collectRows, summarize } from "./lib/sql-results.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SUPABASE = join(ROOT, "supabase");
const bootstrap = process.argv.includes("--bootstrap");

const url = process.env.SUPABASE_DB_URL?.trim() ?? "";
if (!/^postgres(ql)?:\/\//i.test(url)) {
  console.error("Set SUPABASE_DB_URL to a postgres:// connection string.");
  process.exit(1);
}

/** Never print the connection string or anything that looks like a credential. */
function safe(err) {
  const msg = err instanceof Error ? err.message : String(err);
  return msg
    .replace(/postgres(ql)?:\/\/\S+/gi, "[redacted]")
    .replace(/password=\S+/gi, "password=[redacted]")
    .slice(0, 300);
}

const read = (...p) => readFileSync(join(SUPABASE, ...p), "utf8");
const sqlFiles = (dir) =>
  readdirSync(join(SUPABASE, dir))
    .filter((n) => n.endsWith(".sql"))
    .sort();

const client = new pg.Client({
  connectionString: url,
  connectionTimeoutMillis: 30_000,
});

async function prepare() {
  const { rows } = await client.query(
    "select 1 from information_schema.schemata where schema_name = 'auth'",
  );
  if (rows.length > 0) {
    throw new Error(
      "--bootstrap needs an EMPTY database (an `auth` schema already exists). Refusing to continue.",
    );
  }
  await client.query(read("tests", "ci", "bootstrap.sql"));
  for (const name of sqlFiles("migrations")) {
    // pg_cron is simulated by bootstrap.sql (the real extension only exists in Supabase).
    const sql = read("migrations", name).replace(
      /^create extension if not exists pg_cron.*$/gm,
      "-- (pg_cron simulated by supabase/tests/ci/bootstrap.sql)",
    );
    try {
      await client.query("begin");
      await client.query(sql);
      await client.query("commit");
    } catch (err) {
      await client.query("rollback").catch(() => undefined);
      throw new Error(`migration ${name} failed: ${safe(err)}`, { cause: err });
    }
  }
  await client.query(read("seed.sql"));
  await client.query(read("tests", "ci", "after-seed.sql"));
  console.log(
    `bootstrap: ${sqlFiles("migrations").length} migrations + seed applied`,
  );
}

async function runTests() {
  const results = [];
  for (const name of sqlFiles("tests")) {
    try {
      const rows = collectRows(await client.query(read("tests", name)));
      results.push({ file: name, rows });
    } catch (err) {
      // Test files run inside BEGIN...ROLLBACK; leave the connection usable for the next one.
      await client.query("rollback").catch(() => undefined);
      results.push({ file: name, rows: [], error: safe(err) });
    }
  }
  return results;
}

try {
  await client.connect();
  if (bootstrap) await prepare();
  const results = await runTests();
  for (const f of results) {
    const failed = f.rows.filter((r) => r.passed !== true).length;
    const status = f.error ? "ERROR" : failed > 0 ? "FAIL " : "ok   ";
    console.log(
      `${status} ${f.file} (${f.rows.length} tests${f.error ? `: ${f.error}` : ""})`,
    );
  }
  const s = summarize(results);
  for (const f of s.failed)
    console.log(`  FAILED ${f.file} ${f.test_id}: ${f.detail}`);
  console.log(
    s.ok
      ? `OK: ${s.total} SQL tests passed in ${results.length} files`
      : `FAILED: ${s.failed.length} failed test(s), ${s.errors.length} file error(s), of ${s.total} tests`,
  );
  process.exitCode = s.ok ? 0 : 1;
} catch (err) {
  console.error(`run-sql-tests: ${safe(err)}`);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => undefined);
}
