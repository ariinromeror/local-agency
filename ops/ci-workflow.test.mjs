import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const CI = readFileSync(
  new URL("../.github/workflows/ci.yml", import.meta.url),
  "utf8",
);

/** Text of one top-level job of the workflow. */
function job(name) {
  const start = CI.indexOf(`\n  ${name}:`);
  if (start === -1) throw new Error(`job not found: ${name}`);
  const next = CI.slice(start + 1).search(/\n {2}[a-z][\w-]*:\n/);
  return CI.slice(start, next === -1 ? undefined : start + 1 + next);
}

describe("CI runs the SQL tests (DB-07)", () => {
  it("has a db-tests job against a PostgreSQL 16 service", () => {
    const j = job("db-tests");
    expect(j).toContain("image: postgres:16");
    expect(j).toContain("pg_isready");
  });

  it("db-tests runs every suite through ops/run-sql-tests.mjs on an empty database", () => {
    const j = job("db-tests");
    expect(j).toContain("run: node ops/run-sql-tests.mjs --bootstrap");
    expect(j).toMatch(
      /SUPABASE_DB_URL: postgres:\/\/postgres:postgres@localhost:5432\/postgres/,
    );
  });

  it("the existing ci job still checks migrations", () => {
    expect(job("ci")).toContain("pnpm check:migrations");
  });
});

describe("CI blocks dead code (knip)", () => {
  it("the ci job runs knip after lint and migrations so a dead-code finding never hides them", () => {
    const j = job("ci");
    expect(j).toContain("run: pnpm knip");
    expect(j.indexOf("run: pnpm knip")).toBeGreaterThan(
      j.indexOf("run: pnpm lint"),
    );
    expect(j.indexOf("run: pnpm knip")).toBeGreaterThan(
      j.indexOf("run: pnpm check:migrations"),
    );
  });
});
