import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgencyApiEnv } from "./env.js";
import { fakeEnv } from "./fake-supabase.js";
import worker from "./index.js";

const TENANT = "11111111-1111-4111-8111-111111111111";
const ORIGIN = "https://crm-agencia.pages.dev";
const env: AgencyApiEnv = {
  ...fakeEnv,
  AGENCY_API_AUTH_MODE: "origin-only",
  AGENCY_DASHBOARD_ORIGINS: ORIGIN,
};

type Call = { target: string; body: unknown };

/** Supabase falso: el negocio, la función de resumen y la última entrada. */
function stubSupabase(
  opts: {
    tenant?: unknown[];
    summary?: unknown;
    lastSeen?: unknown[];
  } = {},
) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = new URL(String(url));
      calls.push({
        target: u.pathname + u.search,
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      if (u.pathname === "/rest/v1/tenants") {
        return Response.json(
          opts.tenant ?? [
            {
              id: TENANT,
              branding: { template_id: "restaurante" },
              countries: { timezone: "America/Guayaquil", currency: "USD" },
            },
          ],
        );
      }
      if (u.pathname === "/rest/v1/rpc/kitchen_period_summary") {
        return Response.json(
          opts.summary ?? {
            soldMinor: 3600,
            dishesSold: 3,
            ingredientsCostMinor: 1500,
            expensesMinor: 30000,
            boughtMinor: 1000,
            earnedMinor: -27900,
            reservations: 2,
          },
        );
      }
      if (u.pathname === "/rest/v1/tenant_members") {
        return Response.json(opts.lastSeen ?? [{ last_seen_at: null }]);
      }
      return new Response("unexpected", { status: 500 });
    }),
  );
  return calls;
}

const get = (id = TENANT) =>
  worker.fetch(
    new Request(`https://api.example/tenants/${id}/restaurant`, {
      headers: { origin: ORIGIN },
    }),
    env,
  );

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("GET /tenants/:id/restaurant", () => {
  it("devuelve las cifras de la función de resumen tal cual (D8, sin recalcular)", async () => {
    stubSupabase({ lastSeen: [{ last_seen_at: "2026-12-11T10:00:00Z" }] });
    const res = await get();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      soldMinor: 3600,
      earnedMinor: -27900,
      reservations: 2,
      currency: "USD",
      lastSeenAt: "2026-12-11T10:00:00Z",
    });
  });

  it("pide el mes actual del negocio a kitchen_period_summary", async () => {
    vi.useFakeTimers();
    // 2026-01-01 03:00 UTC = 31 dic 22:00 en Guayaquil → el mes es DICIEMBRE.
    vi.setSystemTime(new Date("2026-01-01T03:00:00Z"));
    const calls = stubSupabase();
    await get();
    vi.useRealTimers();
    const rpc = calls.find((c) => c.target.endsWith("kitchen_period_summary"));
    expect(rpc?.body).toEqual({
      p_tenant: TENANT,
      p_from: "2025-12-01",
      p_to: "2025-12-31",
    });
  });

  it("una tienda que no es restaurante → 404 y no calcula nada", async () => {
    const calls = stubSupabase({
      tenant: [
        {
          id: TENANT,
          branding: { template_id: "boutique" },
          countries: { timezone: "America/Guayaquil" },
        },
      ],
    });
    const res = await get();
    expect(res.status).toBe(404);
    expect(calls.some((c) => c.target.includes("kitchen_period_summary"))).toBe(
      false,
    );
  });

  it("un negocio que no existe → 404", async () => {
    stubSupabase({ tenant: [] });
    expect((await get()).status).toBe(404);
  });

  it("sin entrada del dueño → lastSeenAt null", async () => {
    stubSupabase({ lastSeen: [] });
    const body = (await (await get()).json()) as { lastSeenAt: unknown };
    expect(body.lastSeenAt).toBeNull();
  });
});
