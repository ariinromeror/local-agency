import { describe, expect, it } from "vitest";
import type { OwnerContext } from "./auth.js";
import type { OwnerApiEnv } from "./env.js";
import { fakeFetch, jsonResponse } from "./fake-fetch.js";
import { ApiError } from "./http.js";
import { fetchStoreUrl, parseStoreUrl, projectFromSiteUrl } from "./site.js";

const env: OwnerApiEnv = {
  SUPABASE_URL: "https://proj.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "k".repeat(32),
  OWNER_PANEL_ORIGINS: "https://panel.example",
};
const CTX: OwnerContext = {
  userId: "u1",
  email: "a@b.co",
  tenantId: "t1",
  tenantName: "Boutique",
  tenantSlug: "boutique-aurora",
  currency: "USD",
  timezone: "America/Guayaquil",
  readOnly: false,
};

function withSite(externalId: unknown) {
  return fakeFetch(() =>
    jsonResponse([{ kind: "site", external_id: externalId }]),
  );
}

describe("parseStoreUrl: proyectos de la plataforma", () => {
  it.each([
    "panel-negocios",
    "crm-agencia",
    "mimbri-web",
    "agency-landing",
    "vista-previa-tiendas",
  ])("rechaza %s como dirección de una tienda", (name) => {
    expect(parseStoreUrl(`https://${name}.pages.dev`)).toBeNull();
    expect(parseStoreUrl(`https://${name}.mimbri.com`)).toBeNull();
  });
});

describe("parseStoreUrl", () => {
  it("gives the project and the address without the trailing slash", () => {
    expect(parseStoreUrl("https://boutique-aurora.mimbri.com/")).toEqual({
      project: "boutique-aurora",
      url: "https://boutique-aurora.mimbri.com",
    });
    expect(parseStoreUrl("https://boutique-aurora.pages.dev")).toEqual({
      project: "boutique-aurora",
      url: "https://boutique-aurora.pages.dev",
    });
  });
  it.each([
    "https://a.b.mimbri.com",
    "http://x.mimbri.com",
    "https://x.mimbri.com/ruta",
    "https://mimbri.com",
    "https://x.mimbri.com.evil.com",
    "https://-x.mimbri.com",
    null,
  ])("is null for %s", (siteUrl) => {
    expect(parseStoreUrl(siteUrl)).toBeNull();
  });
});

describe("projectFromSiteUrl", () => {
  it("takes the project from a mimbri.com address", () => {
    expect(projectFromSiteUrl("https://boutique-aurora.mimbri.com/")).toBe(
      "boutique-aurora",
    );
  });
  it("takes the project from a pages.dev address", () => {
    expect(projectFromSiteUrl("https://boutique-aurora.pages.dev/")).toBe(
      "boutique-aurora",
    );
  });
  it("rejects anything else", () => {
    expect(projectFromSiteUrl("https://evil.example/x")).toBeNull();
    expect(projectFromSiteUrl("https://a.b.pages.dev")).toBeNull();
    expect(projectFromSiteUrl(null)).toBeNull();
  });
});

describe("fetchStoreUrl", () => {
  it("returns the address without a trailing slash", async () => {
    const { fetchImpl, calls } = withSite("https://boutique-aurora.pages.dev/");
    expect(await fetchStoreUrl(env, CTX, fetchImpl)).toBe(
      "https://boutique-aurora.pages.dev",
    );
    expect(calls[0]?.url).toContain(
      "tenant_id=eq.t1&kind=eq.site&select=kind,external_id",
    );
  });

  it("returns the saved mimbri.com address, not one rebuilt from the project", async () => {
    const { fetchImpl } = withSite("https://boutique-aurora.mimbri.com/");
    expect(await fetchStoreUrl(env, CTX, fetchImpl)).toBe(
      "https://boutique-aurora.mimbri.com",
    );
  });

  it("returns null for a subdomain of a mimbri.com project", async () => {
    const { fetchImpl } = withSite("https://a.b.mimbri.com");
    expect(await fetchStoreUrl(env, CTX, fetchImpl)).toBeNull();
  });

  it("returns null for a foreign address", async () => {
    const { fetchImpl } = withSite("https://evil.example/x");
    expect(await fetchStoreUrl(env, CTX, fetchImpl)).toBeNull();
  });

  it("returns null for a subdomain of a project", async () => {
    const { fetchImpl } = withSite("https://a.b.pages.dev");
    expect(await fetchStoreUrl(env, CTX, fetchImpl)).toBeNull();
  });

  it("returns null when there are no rows", async () => {
    const { fetchImpl } = fakeFetch(() => jsonResponse([]));
    expect(await fetchStoreUrl(env, CTX, fetchImpl)).toBeNull();
  });

  it("Supabase 500 → 503", async () => {
    const { fetchImpl } = fakeFetch(() => jsonResponse({}, 500));
    await expect(fetchStoreUrl(env, CTX, fetchImpl)).rejects.toEqual(
      new ApiError("service_unavailable", 503),
    );
  });
});
