import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeFetch, jsonResponse } from "../../owner-api/src/fake-fetch.js";
import { createHandler } from "../../owner-api/src/index.js";
import type { AgencyApiEnv } from "./env.js";
import { fakeEnv } from "./fake-supabase.js";
import worker from "./index.js";

/**
 * Prueba de conexión de la fase 6: el dueño vende en el panel (owner-api) y la ficha del CRM
 * (agency-api) enseña las MISMAS cifras que «Resumen del mes». Una sola «base» falsa para los dos,
 * con una sola cuenta (la de `kitchen_period_summary`).
 */

const T = "11111111-1111-4111-8111-111111111111";
const ORIGIN = "https://panel.example";
const CRM = "https://crm-agencia.pages.dev";
const NOW = Date.UTC(2026, 11, 15, 17); // 15 dic 2026, 12:00 en Guayaquil
const DISH = "d1000000-0000-4000-8000-000000000001";

const ownerEnv = {
  SUPABASE_URL: "https://x.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "k".repeat(32),
  OWNER_PANEL_ORIGINS: ORIGIN,
};
const agencyEnv: AgencyApiEnv = {
  ...fakeEnv,
  AGENCY_API_AUTH_MODE: "origin-only",
  AGENCY_DASHBOARD_ORIGINS: CRM,
};

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("prueba de conexión de la fase 6", () => {
  it("vendo en el panel → el CRM muestra el mismo «Vendió» y «Ganó» que el Resumen del mes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    const sales: { day: string; price: number; cost: number }[] = [];
    const { fetchImpl } = fakeFetch((call) => {
      const body = call.init?.body ? JSON.parse(String(call.init.body)) : {};
      if (call.url.includes("/rpc/sell_kitchen_dish")) {
        sales.push({ day: body.p_day, price: 1200, cost: 500 });
        return jsonResponse({ status: "sold", sale_id: T, shortage: [] });
      }
      if (call.url.includes("/rpc/kitchen_period_summary")) {
        const sold = sales.filter(
          (s) => s.day >= body.p_from && s.day <= body.p_to,
        );
        const soldMinor = sold.reduce((n, s) => n + s.price, 0);
        const cost = sold.reduce((n, s) => n + s.cost, 0);
        return jsonResponse({
          soldMinor,
          dishesSold: sold.length,
          ingredientsCostMinor: cost,
          expensesMinor: 700,
          boughtMinor: 0,
          earnedMinor: soldMinor - cost - 700,
          reservations: 2,
        });
      }
      if (call.url.includes("/rest/v1/tenants")) {
        return jsonResponse([
          {
            id: T,
            branding: { template_id: "restaurante" },
            countries: { timezone: "America/Guayaquil", currency: "USD" },
          },
        ]);
      }
      if (call.url.includes("/rest/v1/tenant_members")) {
        return jsonResponse([{ last_seen_at: "2026-12-14T10:00:00Z" }]);
      }
      return jsonResponse([]);
    });
    vi.stubGlobal("fetch", fetchImpl);

    const owner = createHandler({
      auth: {
        resolve: async () => ({
          userId: "u1",
          email: "a@b.co",
          tenantId: T,
          tenantName: "Bar Sol",
          tenantSlug: "bar-sol",
          currency: "USD",
          timezone: "America/Guayaquil",
          readOnly: false,
        }),
      },
      fetchImpl,
      now: () => NOW,
    });
    for (let i = 0; i < 2; i++) {
      const sold = await owner(
        new Request("https://owner.example/kitchen/sales", {
          method: "POST",
          headers: { origin: ORIGIN },
          body: JSON.stringify({ dishId: DISH }),
        }),
        ownerEnv,
      );
      expect(sold.status).toBe(200);
    }

    const month = (await (
      await owner(
        new Request("https://owner.example/kitchen/month?month=2026-12", {
          headers: { origin: ORIGIN },
        }),
        ownerEnv,
      )
    ).json()) as { summary: { soldMinor: number; earnedMinor: number } };
    const card = (await (
      await worker.fetch(
        new Request(`https://api.example/tenants/${T}/restaurant`, {
          headers: { origin: CRM },
        }),
        agencyEnv,
      )
    ).json()) as { soldMinor: number; earnedMinor: number };

    expect(month.summary.soldMinor).toBe(2400);
    expect(card.soldMinor).toBe(month.summary.soldMinor);
    expect(card.earnedMinor).toBe(month.summary.earnedMinor);
  });
});
