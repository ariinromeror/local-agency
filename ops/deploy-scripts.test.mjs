import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Cloudflare Pages only promotes a deployment to Production when its --branch
 * matches the project's configured production branch (main
 * for both crm-agencia and horno-del-barrio). Without it, `wrangler pages
 * deploy` infers the branch from local git context and the deploy silently
 * lands as Preview, leaving the live site stuck on whatever was last promoted.
 */
const PRODUCTION_BRANCH = "phase/3-sheets-catalog";
const WEB_BRANCH = "main";

function deployScript(pkgPath) {
  const pkg = JSON.parse(
    readFileSync(new URL(pkgPath, import.meta.url), "utf8"),
  );
  const script = pkg.scripts?.["deploy:pages"];
  if (!script) throw new Error(`no deploy:pages script in ${pkgPath}`);
  return script;
}

describe("manual deploy:pages scripts tag the configured production branch", () => {
  it("agency-dashboard (CRM)", () => {
    expect(deployScript("../apps/agency-dashboard/package.json")).toContain(
      `--branch=${PRODUCTION_BRANCH}`,
    );
  });

  it("web (tenant stores)", () => {
    expect(deployScript("../apps/web/package.json")).toContain(
      `--branch=${WEB_BRANCH}`,
    );
  });

  it("owner-panel (panel del dueño)", () => {
    expect(deployScript("../apps/owner-panel/package.json")).toContain(
      `--branch=${PRODUCTION_BRANCH}`,
    );
  });
});

describe("dirección del panel", () => {
  const toml = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

  it("owner-api acepta la dirección nueva y la vieja (respaldo)", () => {
    const line = toml("../apps/owner-api/wrangler.toml")
      .split("\n")
      .find((l) => l.startsWith("OWNER_PANEL_ORIGINS"));
    expect(line).toContain("https://panel.mimbri.com");
    expect(line).toContain("https://panel-negocios.pages.dev");
  });

  it("agency-api manda el enlace del correo a panel.mimbri.com", () => {
    expect(toml("../apps/agency-api/wrangler.toml")).toContain(
      'OWNER_PANEL_URL = "https://panel.mimbri.com"',
    );
  });

  it("order-worker se identifica con panel.mimbri.com en los avisos", () => {
    expect(toml("../apps/order-worker/wrangler.toml")).toContain(
      'VAPID_SUBJECT = "https://panel.mimbri.com"',
    );
  });
});

describe("fotos en R2 (paso 35)", () => {
  const toml = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

  for (const app of ["agency-api", "owner-api"]) {
    it(`${app} tiene el bucket mimbri-media como MEDIA y las variables públicas`, () => {
      const t = toml(`../apps/${app}/wrangler.toml`);
      expect(t).toContain("[[r2_buckets]]");
      expect(t).toContain('binding = "MEDIA"');
      expect(t).toContain('bucket_name = "mimbri-media"');
      expect(t).toContain('MEDIA_PUBLIC_BASE = "https://media.mimbri.com"');
      expect(t).toContain('MEDIA_PLAN_MB = "10240"');
    });
  }

  it("el CORS de R2 deja subir (PUT) a los tres orígenes y nada más", () => {
    const cors = JSON.parse(
      readFileSync(new URL("./r2-cors.json", import.meta.url), "utf8"),
    );
    expect(cors.rules).toHaveLength(1);
    const [{ allowed, maxAgeSeconds }] = cors.rules;
    expect(allowed.origins).toEqual([
      "https://crm-agencia.pages.dev",
      "https://panel.mimbri.com",
      "https://panel-negocios.pages.dev",
    ]);
    expect(allowed.methods).toEqual(["PUT", "GET", "HEAD"]);
    expect(allowed.headers).toEqual(["content-type", "cache-control"]);
    expect(maxAgeSeconds).toBe(3600);
  });
});
