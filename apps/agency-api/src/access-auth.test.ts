import { describe, expect, it } from "vitest";
import {
  hasValidServiceToken,
  isCallerAuthorized,
  resolveAuthMode,
} from "./access-auth.js";
import type { AgencyApiEnv } from "./env.js";

function baseEnv(over: Partial<AgencyApiEnv> = {}): AgencyApiEnv {
  return {
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "x".repeat(40),
    AGENCY_DASHBOARD_ORIGINS:
      "http://127.0.0.1:4322,https://crm-agencia.pages.dev",
    ...over,
  };
}

describe("resolveAuthMode", () => {
  it("uses service-token when secrets present and mode unset", () => {
    expect(
      resolveAuthMode({
        CF_ACCESS_CLIENT_ID: "id",
        CF_ACCESS_CLIENT_SECRET: "secret",
      }),
    ).toBe("service-token");
  });
  it("defaults to service-token when mode and secrets are both unset", () => {
    expect(resolveAuthMode({})).toBe("service-token");
  });
  it("honors origin-only", () => {
    expect(resolveAuthMode({ AGENCY_API_AUTH_MODE: "origin-only" })).toBe(
      "origin-only",
    );
  });
});

describe("hasValidServiceToken", () => {
  it("accepts matching headers", () => {
    const req = new Request("https://api.example/tenants", {
      headers: {
        "CF-Access-Client-Id": "id1",
        "CF-Access-Client-Secret": "sec1",
      },
    });
    expect(
      hasValidServiceToken(req, {
        CF_ACCESS_CLIENT_ID: "id1",
        CF_ACCESS_CLIENT_SECRET: "sec1",
      }),
    ).toBe(true);
  });
  it("rejects wrong secret", () => {
    const req = new Request("https://api.example/tenants", {
      headers: {
        "CF-Access-Client-Id": "id1",
        "CF-Access-Client-Secret": "nope",
      },
    });
    expect(
      hasValidServiceToken(req, {
        CF_ACCESS_CLIENT_ID: "id1",
        CF_ACCESS_CLIENT_SECRET: "sec1",
      }),
    ).toBe(false);
  });
});

describe("isCallerAuthorized", () => {
  it("allows GET /health without token", () => {
    const req = new Request("https://api.example/health");
    expect(
      isCallerAuthorized(req, baseEnv(), { path: "/health", method: "GET" }),
    ).toBe(true);
  });

  it("service-token mode rejects bare request", () => {
    const env = baseEnv({
      AGENCY_API_AUTH_MODE: "service-token",
      CF_ACCESS_CLIENT_ID: "id1",
      CF_ACCESS_CLIENT_SECRET: "sec1",
    });
    const req = new Request("https://api.example/tenants", {
      headers: { Origin: "https://crm-agencia.pages.dev" },
    });
    expect(
      isCallerAuthorized(req, env, { path: "/tenants", method: "GET" }),
    ).toBe(false);
  });

  it("service-token mode allows matching CF-Access headers without Origin", () => {
    const env = baseEnv({
      AGENCY_API_AUTH_MODE: "service-token",
      CF_ACCESS_CLIENT_ID: "id1",
      CF_ACCESS_CLIENT_SECRET: "sec1",
    });
    const req = new Request("https://api.example/tenants", {
      headers: {
        "CF-Access-Client-Id": "id1",
        "CF-Access-Client-Secret": "sec1",
      },
    });
    expect(
      isCallerAuthorized(req, env, { path: "/tenants", method: "GET" }),
    ).toBe(true);
  });

  it("origin-only allows listed Origin", () => {
    const env = baseEnv({ AGENCY_API_AUTH_MODE: "origin-only" });
    const req = new Request("https://api.example/tenants", {
      headers: { Origin: "http://127.0.0.1:4322" },
    });
    expect(
      isCallerAuthorized(req, env, { path: "/tenants", method: "GET" }),
    ).toBe(true);
  });

  it("origin-only rejects missing Origin", () => {
    const env = baseEnv({ AGENCY_API_AUTH_MODE: "origin-only" });
    const req = new Request("https://api.example/tenants");
    expect(
      isCallerAuthorized(req, env, { path: "/tenants", method: "GET" }),
    ).toBe(false);
  });

  it("rejects an allowed Origin when mode and secrets are unset", () => {
    const req = new Request("https://api.example/tenants", {
      headers: { Origin: "https://crm-agencia.pages.dev" },
    });
    expect(
      isCallerAuthorized(req, baseEnv(), { path: "/tenants", method: "GET" }),
    ).toBe(false);
  });
});
