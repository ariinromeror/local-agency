/**
 * Apply pending SQL migrations to the remote Supabase Postgres (dev).
 *
 * Connection: SUPABASE_DB_URL from .env.local only.
 * Prefer the pooler **session** mode URI (typically port 5432 on the pooler host,
 * or the "direct/session" connection string from the dashboard). Transaction-mode
 * poolers (often port 6543) are unsuitable for multi-statement DDL and explicit
 * BEGIN/COMMIT per file.
 *
 * Never logs the connection string, user, password, or query string.
 *
 * Usage (from repo root):
 *   node --env-file=.env.local ops/apply-migrations.mjs
 *   node --env-file=.env.local ops/apply-migrations.mjs --mark-baseline
 *   node --env-file=.env.local ops/apply-migrations.mjs --seed
 *
 *   node --env-file=.env.local ops/apply-migrations.mjs --test <suite>   (any file of supabase/tests/, e.g. rls, billing, retention, rls_guard)
 *
 * --mark-baseline: insert schema_migrations rows for files before 20261025160000
 *   WITHOUT executing them. Only after human confirmation in chat.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATIONS_DIR = join(ROOT, "supabase", "migrations");
const SEED_PATH = join(ROOT, "supabase", "seed.sql");
const TESTS_DIR = join(ROOT, "supabase", "tests");

/** First billing-extension migration; earlier files are baseline-only. */
const BILLING_FIRST_TS = "20261025160000";

const MIGRATION_NAME = /^(\d{14})_([a-z0-9]+(?:_[a-z0-9]+)*)\.sql$/;

const args = new Set(process.argv.slice(2));

/**
 * @param {string} message
 * @returns {never}
 */
function fail(message) {
  console.error(message);
  process.exit(1);
}

function listMigrationFiles() {
  const names = readdirSync(MIGRATIONS_DIR)
    .filter((n) => n.endsWith(".sql"))
    .sort();
  for (const name of names) {
    if (!MIGRATION_NAME.test(name)) {
      fail(`Invalid migration filename: ${name}`);
    }
  }
  return names;
}

/**
 * @param {string} filename
 */
function isBaselineCandidate(filename) {
  return filename.slice(0, 14) < BILLING_FIRST_TS;
}

/**
 * Sanitize DB errors: never echo connection details.
 * @param {unknown} err
 */
function genericError(err) {
  if (!(err instanceof Error)) return "unknown error";
  const msg = err.message || "error";
  // Strip anything that looks like a URL or password-ish fragment.
  return msg
    .replace(/postgres(ql)?:\/\/\S+/gi, "[redacted]")
    .replace(/password=\S+/gi, "password=[redacted]")
    .replace(/:[^:@/]+@/g, ":[redacted]@")
    .slice(0, 240);
}

/**
 * @param {import('pg').Client} client
 */
async function ensureMigrationsTable(client) {
  await client.query(`
    create table if not exists public.schema_migrations (
      filename text primary key,
      applied_at timestamptz not null default now()
    );
  `);
}

/**
 * @param {import('pg').Client} client
 * @returns {Promise<Set<string>>}
 */
async function loadApplied(client) {
  const { rows } = await client.query(
    `select filename from public.schema_migrations`,
  );
  return new Set(rows.map((r) => r.filename));
}

/**
 * @param {import('pg').Client} client
 * @param {string} filename
 * @param {string} absolutePath
 */
async function applyOneMigration(client, filename, absolutePath) {
  const sql = readFileSync(absolutePath, "utf8");
  try {
    await client.query("begin");
    await client.query(sql);
    await client.query(
      `insert into public.schema_migrations (filename) values ($1)`,
      [filename],
    );
    await client.query("commit");
    console.log(`${filename}\tapplied`);
  } catch (err) {
    try {
      await client.query("rollback");
    } catch {
      /* ignore rollback errors */
    }
    console.log(`${filename}\tfailed\t${genericError(err)}`);
    process.exit(1);
  }
}

/**
 * Seed/tests own their BEGIN/COMMIT/ROLLBACK. Do not wrap again (nested BEGIN
 * would make an inner ROLLBACK abort the outer transaction).
 * @param {import('pg').Client} client
 * @param {string} label
 * @param {string} absolutePath
 */
async function runSqlFile(client, label, absolutePath) {
  const sql = readFileSync(absolutePath, "utf8");
  try {
    const result = await client.query(sql);
    // node-pg: multi-statement → array of Result; print rowsets (tests B*/T*).
    const batches = Array.isArray(result) ? result : [result];
    for (const batch of batches) {
      if (batch?.rows?.length) {
        const cols =
          batch.fields?.map((f) => f.name) ?? Object.keys(batch.rows[0]);
        console.log(cols.join("\t"));
        for (const row of batch.rows) {
          console.log(cols.map((c) => String(row[c])).join("\t"));
        }
      }
    }
    console.log(`${label}\tapplied`);
  } catch (err) {
    console.log(`${label}\tfailed\t${genericError(err)}`);
    process.exit(1);
  }
}

async function main() {
  const dbUrl = process.env.SUPABASE_DB_URL?.trim() ?? "";
  if (!dbUrl) {
    fail("Missing required environment variable: SUPABASE_DB_URL");
  }

  // Session-mode check without parsing via URL() (passwords may contain
  // characters that break the WHATWG URL parser). Never log dbUrl.
  if (!/^postgres(ql)?:\/\//i.test(dbUrl)) {
    fail("SUPABASE_DB_URL must start with postgres:// or postgresql://");
  }
  if (/:6543(?:\/|\?|$)/.test(dbUrl)) {
    fail(
      "Refusing transaction-mode pooler (port 6543). Use a session-mode connection (typically port 5432).",
    );
  }

  const client = new pg.Client({
    connectionString: dbUrl,
    // Avoid logging connection parameters via pg internals in our handlers.
    connectionTimeoutMillis: 30_000,
  });

  try {
    await client.connect();
  } catch (err) {
    fail(`Connection failed: ${genericError(err)}`);
  }

  try {
    await ensureMigrationsTable(client);

    if (args.has("--mark-baseline")) {
      const files = listMigrationFiles().filter(isBaselineCandidate);
      for (const filename of files) {
        const applied = await loadApplied(client);
        if (applied.has(filename)) {
          console.log(`${filename}\tskipped\talready in schema_migrations`);
          continue;
        }
        try {
          await client.query("begin");
          await client.query(
            `insert into public.schema_migrations (filename) values ($1)`,
            [filename],
          );
          await client.query("commit");
          console.log(`${filename}\tapplied\tbaseline mark only`);
        } catch (err) {
          try {
            await client.query("rollback");
          } catch {
            /* ignore */
          }
          console.log(`${filename}\tfailed\t${genericError(err)}`);
          process.exit(1);
        }
      }
      return;
    }

    if (args.has("--seed")) {
      await runSqlFile(client, "seed.sql", SEED_PATH);
      return;
    }

    if (args.has("--test")) {
      const which = process.argv[process.argv.indexOf("--test") + 1] ?? "";
      // `billing` and `rls` are the original short names; any other name is the file name
      // (without .sql) of a suite in supabase/tests/, e.g. `--test retention`.
      const aliases = { billing: "billing_rules", rls: "rls_isolation" };
      const name = aliases[which] ?? which;
      if (
        !/^[a-z][a-z0-9_]*$/.test(name) ||
        !existsSync(join(TESTS_DIR, `${name}.sql`))
      ) {
        const available = readdirSync(TESTS_DIR)
          .filter((n) => n.endsWith(".sql"))
          .map((n) => n.slice(0, -4))
          .join(" | ");
        fail(`Usage: --test <suite>. Available: ${available}`);
      }
      await runSqlFile(client, `${name}.sql`, join(TESTS_DIR, `${name}.sql`));
      return;
    }

    // Default: apply pending migrations (not baseline-only files unless already marked).
    const applied = await loadApplied(client);
    const pending = listMigrationFiles().filter((name) => {
      if (isBaselineCandidate(name)) {
        // Baseline files are never executed by this path; only marked via --mark-baseline.
        if (!applied.has(name)) {
          console.log(
            `${name}\tskipped\tbaseline not marked (use --mark-baseline after human OK)`,
          );
        } else {
          console.log(`${name}\tskipped\talready applied`);
        }
        return false;
      }
      return !applied.has(name);
    });

    if (pending.length === 0) {
      console.log("(none)\tskipped\tno pending migrations");
      return;
    }

    for (const filename of pending) {
      await applyOneMigration(client, filename, join(MIGRATIONS_DIR, filename));
    }
  } finally {
    await client.end().catch(() => undefined);
  }
}

main().catch((err) => {
  fail(`Unexpected failure: ${genericError(err)}`);
});
