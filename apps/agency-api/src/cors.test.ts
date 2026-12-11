import { describe, expect, it } from "vitest";
import { corsHeaders, isOriginAllowed } from "./cors.js";

describe("isOriginAllowed", () => {
  const allowed = "http://127.0.0.1:4322,https://crm-agencia.pages.dev";

  it("rejects missing Origin", () => {
    const req = new Request("https://agency-api.example/tenants");
    expect(isOriginAllowed(req, allowed)).toBe(false);
  });

  it("allows listed Origin", () => {
    const req = new Request("https://agency-api.example/tenants", {
      headers: { Origin: "https://crm-agencia.pages.dev" },
    });
    expect(isOriginAllowed(req, allowed)).toBe(true);
  });

  it("rejects unknown Origin", () => {
    const req = new Request("https://agency-api.example/tenants", {
      headers: { Origin: "https://evil.example" },
    });
    expect(isOriginAllowed(req, allowed)).toBe(false);
  });
});

describe("corsHeaders", () => {
  it("permite DELETE (borrar un negocio desde el CRM en desarrollo)", () => {
    const req = new Request("https://agency-api.example/tenants", {
      headers: { Origin: "http://127.0.0.1:4322" },
    });
    const headers = corsHeaders(req, "http://127.0.0.1:4322") as Record<
      string,
      string
    >;
    expect(headers["Access-Control-Allow-Methods"]).toContain("DELETE");
  });
});
