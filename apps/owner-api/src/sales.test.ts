import { describe, expect, it, vi } from "vitest";
import type { OwnerContext } from "./auth.js";
import type { OwnerApiEnv } from "./env.js";
import { fakeFetch, jsonResponse } from "./fake-fetch.js";
import { ApiError } from "./http.js";
import { getSales, parseSalesRange } from "./sales.js";

const env: OwnerApiEnv = {
  SUPABASE_URL: "https://proj.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "k".repeat(32),
  OWNER_PANEL_ORIGINS: "https://panel.example",
};
const T = "11111111-1111-4111-8111-111111111111";
const ctx: OwnerContext = {
  userId: "u1",
  email: "a@b.co",
  tenantId: T,
  tenantName: "Aurora",
  tenantSlug: "aurora",
  currency: "USD",
  timezone: "America/Guayaquil",
  readOnly: false,
};

function range(from: string | null, to: string | null): URLSearchParams {
  const p = new URLSearchParams();
  if (from !== null) p.set("from", from);
  if (to !== null) p.set("to", to);
  return p;
}

describe("parseSalesRange", () => {
  it("acepta un rango válido", () => {
    expect(parseSalesRange(range("2026-11-01", "2026-11-10"))).toEqual({
      from: "2026-11-01",
      to: "2026-11-10",
    });
  });

  it.each([
    ["sin to", range("2026-11-01", null)],
    ["sin from", range(null, "2026-11-01")],
    ["día que no existe", range("2026-02-30", "2026-03-05")],
    ["from después de to", range("2026-11-10", "2026-11-01")],
  ])("%s → 400 invalid_range", (_name, params) => {
    expect(() => parseSalesRange(params)).toThrow(
      expect.objectContaining({ code: "invalid_range", status: 400 }),
    );
  });

  it("acepta 366 días con los dos extremos y rechaza 367", () => {
    expect(parseSalesRange(range("2026-01-01", "2027-01-01"))).toEqual({
      from: "2026-01-01",
      to: "2027-01-01",
    });
    expect(() => parseSalesRange(range("2026-01-01", "2027-01-02"))).toThrow(
      expect.objectContaining({ code: "invalid_range", status: 400 }),
    );
  });
});

describe("getSales", () => {
  it("llama a owner_sales con el negocio de la sesión y los límites del día local", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse({
        count: 2,
        total_minor: 900,
        days: [{ day: "2026-11-10", count: 2, total_minor: 900 }],
      }),
    );
    const out = await getSales(
      env,
      ctx,
      { from: "2026-11-10", to: "2026-11-10" },
      fetchImpl,
    );
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain("/rest/v1/rpc/owner_sales");
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
      p_tenant: T,
      p_from: "2026-11-10T05:00:00.000Z",
      p_to: "2026-11-11T05:00:00.000Z",
      p_tz: "America/Guayaquil",
    });
    expect(out).toEqual({
      from: "2026-11-10",
      to: "2026-11-10",
      count: 2,
      totalMinor: 900,
      days: [{ day: "2026-11-10", count: 2, totalMinor: 900 }],
    });
  });

  it("sin zona horaria → 503 y ninguna llamada", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse({}));
    await expect(
      getSales(
        env,
        { ...ctx, timezone: null },
        { from: "2026-11-10", to: "2026-11-10" },
        fetchImpl,
      ),
    ).rejects.toMatchObject({ code: "service_unavailable", status: 503 });
    expect(calls).toHaveLength(0);
  });

  it("una respuesta mal formada es un error inesperado, no un ApiError", async () => {
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse({ count: 1, total_minor: 5, days: "no" }),
    );
    const err = await getSales(
      env,
      ctx,
      { from: "2026-11-10", to: "2026-11-10" },
      fetchImpl,
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(ApiError);
  });
});
