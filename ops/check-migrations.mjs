/**
 * Structural checks for supabase/migrations/.
 * - Each .sql file must be named YYYYMMDDHHMMSS_nombre.sql
 * - Already-versioned .sql files must not be modified, deleted, or renamed (git)
 * Does not connect to Supabase or the network.
 *
 * Usage: node ops/check-migrations.mjs
 */

import { readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MIGRATION_NAME,
  collectForbiddenChanges,
  makeGit,
} from "./lib/migrations.mjs";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const MIGRATIONS_DIR = join(ROOT, "supabase", "migrations");
const MIGRATIONS_REL = "supabase/migrations";

const git = makeGit(ROOT);

function main() {
  let entries;
  try {
    entries = readdirSync(MIGRATIONS_DIR, { withFileTypes: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Cannot read ${MIGRATIONS_REL}: ${message}`);
    process.exit(1);
  }

  const sqlFiles = entries
    .filter((e) => e.isFile() && e.name.endsWith(".sql"))
    .map((e) => e.name);

  const namingErrors = [];
  for (const name of sqlFiles) {
    if (!MIGRATION_NAME.test(name)) {
      namingErrors.push(
        `${MIGRATIONS_REL}/${name} — expected YYYYMMDDHHMMSS_nombre.sql (nombre: lowercase letters, digits, underscores)`,
      );
    }
  }

  if (namingErrors.length > 0) {
    console.error("Migration naming check failed:");
    for (const e of namingErrors) console.error(`  - ${e}`);
    process.exit(1);
  }

  const forbidden = [
    ...collectForbiddenChanges(
      "working tree vs HEAD",
      ["diff", "--name-status", "HEAD", "--", MIGRATIONS_REL],
      git,
    ),
    ...collectForbiddenChanges(
      "index vs HEAD",
      ["diff", "--cached", "--name-status", "HEAD", "--", MIGRATIONS_REL],
      git,
    ),
  ];

  // In CI PRs: catch commits that already edited an old migration
  const baseRef = process.env.GITHUB_BASE_REF?.trim();
  if (baseRef) {
    const base = `origin/${baseRef}`;
    const mb = git(["merge-base", base, "HEAD"]);
    if (mb.status === 0 && mb.stdout.trim()) {
      const mergeBase = mb.stdout.trim();
      forbidden.push(
        ...collectForbiddenChanges(
          `range ${mergeBase}...HEAD`,
          [
            "diff",
            "--name-status",
            `${mergeBase}...HEAD`,
            "--",
            MIGRATIONS_REL,
          ],
          git,
        ),
      );
    } else {
      console.error(
        `Warning: could not resolve merge-base with ${base}; skipping PR range check.`,
      );
    }
  }

  if (forbidden.length > 0) {
    console.error(
      "Migration immutability check failed: do not modify, delete, or rename .sql files already in git. Add a new migration instead.",
    );
    for (const e of forbidden) console.error(`  - ${e}`);
    process.exit(1);
  }

  const rel = relative(ROOT, MIGRATIONS_DIR).replace(/\\/g, "/");
  console.log(
    `OK: migrations check passed (${sqlFiles.length} .sql file(s) in ${rel})`,
  );
  process.exitCode = 0;
}

try {
  main();
} catch (err) {
  // A git failure must never pass as "no forbidden changes" (audit L-05).
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
}
