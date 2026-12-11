import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * wrangler < 4.59.1 has an OS command injection in `wrangler pages deploy`
 * (the publish workflow runs exactly that command). Audit finding D-02.
 */
const MIN_SAFE = [4, 59, 1] as const;
const APPS = [
  "agency-api",
  "agency-dashboard",
  "order-worker",
  "owner-api",
  "owner-panel",
  "web",
] as const;

function parseExact(version: string): [number, number, number] {
  const m = version.match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!m) throw new Error(`expected an exact x.y.z version, got "${version}"`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

function atLeast(
  v: readonly [number, number, number],
  min: readonly [number, number, number],
): boolean {
  for (let i = 0; i < 3; i += 1) {
    if (v[i]! !== min[i]!) return v[i]! > min[i]!;
  }
  return true;
}

describe("wrangler version (D-02)", () => {
  it.each(APPS)("%s pins wrangler >= 4.59.1 within major 4", (app) => {
    const pkg = JSON.parse(
      readFileSync(
        new URL(`../../${app}/package.json`, import.meta.url),
        "utf8",
      ),
    ) as { devDependencies?: Record<string, string> };
    const version = parseExact(pkg.devDependencies?.["wrangler"] ?? "");
    expect(version[0]).toBe(4);
    expect(atLeast(version, MIN_SAFE)).toBe(true);
  });

  it("parser sanity: 4.42.0 is below the minimum, 4.59.1 and 4.158.0 are not", () => {
    expect(atLeast([4, 42, 0], MIN_SAFE)).toBe(false);
    expect(atLeast([4, 59, 1], MIN_SAFE)).toBe(true);
    expect(atLeast([4, 158, 0], MIN_SAFE)).toBe(true);
  });
});
