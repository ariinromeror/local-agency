import { describe, expect, it } from "vitest";
import type { OwnerContext } from "./auth.js";
import type { createAuth } from "./auth.js";
import type { OwnerApiEnv } from "./env.js";
import { fakeFetch, jsonResponse } from "./fake-fetch.js";
import { createHandler } from "./index.js";
import type { Summary } from "./kitchen-summary.js";

const ORIGIN = "https://panel.example";
const env: OwnerApiEnv = {
  SUPABASE_URL: "https://proj.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "k".repeat(32),
  OWNER_PANEL_ORIGINS: ORIGIN,
};
const T = "11111111-1111-4111-8111-111111111111";
const CTX: OwnerContext = {
  userId: "u1",
  email: "a@b.co",
  tenantId: T,
  tenantName: "Bar Sol",
  tenantSlug: "bar-sol",
  currency: "USD",
  timezone: "America/Guayaquil",
  readOnly: false,
};
type Auth = ReturnType<typeof createAuth>;
const auth = (ctx: OwnerContext): Auth => ({ resolve: async () => ctx });
const UPDATED = "2026-12-13T10:00:00.123456+00:00";
const NOW = Date.UTC(2026, 11, 15, 17); // 15 dic 2026, 12:00 en Guayaquil
const ARROZ = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const SAL = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const D1 = "d1000000-0000-4000-8000-000000000001";
const D2 = "d2000000-0000-4000-8000-000000000002";
const ID_SALE = "5a1e0000-0000-4000-8000-000000000001";
const D3 = "d3000000-0000-4000-8000-000000000003";

function req(path: string): Request {
  return new Request(`https://owner.example${path}`, {
    headers: { origin: ORIGIN },
  });
}

const SUMMARY = {
  soldMinor: 3600,
  dishesSold: 3,
  ingredientsCostMinor: 1500,
  expensesMinor: 30000,
  boughtMinor: 1000,
  earnedMinor: -27900,
  reservations: 2,
};

type Opts = {
  tracked?: boolean;
  priceArroz?: number;
  dishes?: { id: string; name: string; price: number; ingredient: string }[];
  pending?: number;
  summary?: Record<string, unknown>;
};

/** Una «base» falsa de un restaurante: arroz y sal agotados, platos y reservas según `opts`. */
function db(opts: Opts = {}) {
  const tracked = opts.tracked ?? true;
  const dishes = opts.dishes ?? [];
  return fakeFetch((call) => {
    const u = call.url;
    if (u.includes("/rpc/kitchen_period_summary")) {
      return jsonResponse(opts.summary ?? SUMMARY);
    }
    if (u.includes("kitchen_reservations")) {
      return jsonResponse([
        ...Array.from({ length: opts.pending ?? 0 }, (_, i) => ({
          id: `0000000${i}-0000-4000-8000-000000000000`,
          name: "Ana",
          phone: "0991111111",
          day: "2026-12-15",
          time: "20:00",
          people: 2,
          status: "pendiente",
          note: null,
          source: "web",
        })),
        {
          id: "0000000f-0000-4000-8000-000000000000",
          name: "Beto",
          phone: "0992222222",
          day: "2026-12-15",
          time: "21:00",
          people: 4,
          status: "confirmada",
          note: null,
          source: "panel",
        },
        {
          id: "0000000e-0000-4000-8000-000000000000",
          name: "Cris",
          phone: "0993333333",
          day: "2026-12-15",
          time: "21:30",
          people: 3,
          status: "cancelada",
          note: null,
          source: "panel",
        },
      ]);
    }
    if (u.includes("kitchen_stock")) {
      return jsonResponse([
        { ingredient_id: ARROZ, tracked, on_hand: 0 },
        { ingredient_id: SAL, tracked, on_hand: 0.05 },
      ]);
    }
    if (u.includes("kitchen_ingredients")) {
      return jsonResponse([
        {
          id: ARROZ,
          name: "Arroz",
          unit: "kg",
          price_minor: opts.priceArroz ?? 500,
          min_quantity: null,
          updated_at: UPDATED,
        },
        {
          id: SAL,
          name: "Sal",
          unit: "kg",
          price_minor: 50,
          min_quantity: null,
          updated_at: UPDATED,
        },
      ]);
    }
    if (u.includes("kitchen_dishes")) {
      return jsonResponse(
        dishes.map((d) => ({
          id: d.id,
          name: d.name,
          sale_price_minor: d.price,
          updated_at: UPDATED,
          kitchen_dish_items: [{ ingredient_id: d.ingredient, quantity: 0.1 }],
        })),
      );
    }
    if (u.includes("kitchen_settings")) {
      return jsonResponse([{ monthly_dishes_estimate: 300 }]);
    }
    if (u.includes("kitchen_sales") || u.includes("kitchen_expenses")) {
      return jsonResponse([]);
    }
    throw new Error(`unexpected ${u}`);
  });
}

type Body = {
  day: string;
  summary: unknown;
  reservations: { name: string }[];
  alerts: { kind: string; text: string; href: string }[];
};

async function today(opts: Opts) {
  const { fetchImpl, calls } = db(opts);
  const res = await createHandler({
    auth: auth(CTX),
    fetchImpl,
    now: () => NOW,
  })(req("/kitchen/today"), env);
  return { res, body: (await res.json()) as Body, calls };
}

describe("GET /kitchen/today", () => {
  it("da el resumen del día, las reservas de hoy sin canceladas y la fecha", async () => {
    const { res, body } = await today({});
    expect(res.status).toBe(200);
    expect(body.day).toBe("2026-12-15");
    expect(body.summary).toEqual(SUMMARY);
    expect(body.reservations.map((r: { name: string }) => r.name)).toEqual([
      "Beto",
    ]);
  });

  it("pide el resumen de UN solo día (el de hoy en la zona del negocio) para este negocio", async () => {
    const { calls } = await today({});
    const rpc = calls.find((c) =>
      c.url.includes("/rpc/kitchen_period_summary"),
    )!;
    expect(JSON.parse(String(rpc.init?.body))).toEqual({
      p_tenant: T,
      p_from: "2026-12-15",
      p_to: "2026-12-15",
    });
  });

  it("5 avisos posibles → solo 3, en el orden: sin ingrediente, plato en rojo, reserva", async () => {
    const { body } = await today({
      pending: 1,
      dishes: [
        { id: D1, name: "Paella", price: 10, ingredient: ARROZ },
        { id: D2, name: "Lasaña", price: 10, ingredient: SAL },
      ],
    });
    expect(body.alerts.map((a: { kind: string }) => a.kind)).toEqual([
      "sin-ingrediente",
      "sin-ingrediente",
      "plato-rojo",
    ]);
    expect(body.alerts[0]!.text).toBe("Se acabó arroz: 1 plato agotado");
    expect(body.alerts[0]!.href).toBe("/compras");
  });

  it("sin faltas de ingredientes: plato en rojo y luego reservas por confirmar", async () => {
    const { body } = await today({
      tracked: false,
      pending: 2,
      dishes: [{ id: D1, name: "Lasaña", price: 10, ingredient: ARROZ }],
    });
    expect(body.alerts).toEqual([
      {
        kind: "plato-rojo",
        text: "Lasaña te hace perder dinero",
        href: "/platos",
      },
      {
        kind: "reserva-pendiente",
        text: "Tienes 2 reservas por confirmar hoy",
        href: "/reservas",
      },
    ]);
  });

  it("sin inventario llevado nunca hay «se acabó»; sin nada que avisar → alerts vacío", async () => {
    const { body } = await today({
      tracked: false,
      dishes: [{ id: D1, name: "Paella", price: 5000, ingredient: ARROZ }],
    });
    expect(body.alerts).toEqual([]);
  });

  it("dos platos agotados por el mismo ingrediente salen en un solo aviso", async () => {
    const { body } = await today({
      dishes: [
        { id: D1, name: "Paella", price: 5000, ingredient: ARROZ },
        { id: D2, name: "Risotto", price: 5000, ingredient: ARROZ },
        { id: D3, name: "Pan", price: 5000, ingredient: SAL },
      ],
    });
    expect(body.alerts[0]!.text).toBe("Se acabó arroz: 2 platos agotados");
    expect(body.alerts[1]!.text).toBe("No alcanza sal: 1 plato agotado");
  });

  it("un negocio de solo lectura todavía puede ver «Hoy»", async () => {
    const { fetchImpl } = db();
    const res = await createHandler({
      auth: auth({ ...CTX, readOnly: true }),
      fetchImpl,
      now: () => NOW,
    })(req("/kitchen/today"), env);
    expect(res.status).toBe(200);
  });
});

describe("GET /kitchen/month", () => {
  it("diciembre: pide del 1 al 31 y devuelve el resumen", async () => {
    const { fetchImpl, calls } = db();
    const res = await createHandler({
      auth: auth(CTX),
      fetchImpl,
      now: () => NOW,
    })(req("/kitchen/month?month=2026-12"), env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ month: "2026-12", summary: SUMMARY });
    const rpc = calls.find((c) =>
      c.url.includes("/rpc/kitchen_period_summary"),
    )!;
    expect(JSON.parse(String(rpc.init?.body))).toMatchObject({
      p_from: "2026-12-01",
      p_to: "2026-12-31",
    });
  });

  it("febrero de 2028 (bisiesto) termina el 29; sin ?month usa el mes de hoy", async () => {
    const a = db();
    await createHandler({
      auth: auth(CTX),
      fetchImpl: a.fetchImpl,
      now: () => NOW,
    })(req("/kitchen/month?month=2028-02"), env);
    expect(
      (JSON.parse(String(a.calls[0]!.init?.body)) as { p_to: string }).p_to,
    ).toBe("2028-02-29");
    const b = db();
    const res = await createHandler({
      auth: auth(CTX),
      fetchImpl: b.fetchImpl,
      now: () => NOW,
    })(req("/kitchen/month"), env);
    expect(((await res.json()) as { month: string }).month).toBe("2026-12");
  });

  it("un mes mal escrito es 400 y no se consulta nada", async () => {
    const { fetchImpl, calls } = db();
    const res = await createHandler({ auth: auth(CTX), fetchImpl })(
      req("/kitchen/month?month=diciembre"),
      env,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_month" });
    expect(calls).toHaveLength(0);
  });
});

describe("prueba de conexión de la fase 4", () => {
  it("vendo 2 platos y anoto un gasto → «Hoy» y «Resumen del mes» cambian solos", async () => {
    const sales: { day: string; price: number; cost: number }[] = [];
    const expenses: { day: string; amount: number }[] = [];
    const inRange = (d: string, from: string, to: string) =>
      d >= from && d <= to;
    const { fetchImpl } = fakeFetch((call) => {
      const body = call.init?.body ? JSON.parse(String(call.init.body)) : {};
      if (call.url.includes("/rpc/sell_kitchen_dish")) {
        sales.push({ day: body.p_day, price: 1200, cost: 500 });
        return jsonResponse({
          status: "sold",
          sale_id: ID_SALE,
          shortage: [],
        });
      }
      if (
        call.url.includes("kitchen_expenses") &&
        call.init?.method === "POST"
      ) {
        expenses.push({ day: body.spent_on, amount: body.amount_minor });
        return jsonResponse([
          {
            id: ID_SALE,
            kind: body.kind,
            amount_minor: body.amount_minor,
            spent_on: body.spent_on,
            note: null,
            updated_at: UPDATED,
          },
        ]);
      }
      if (call.url.includes("/rpc/kitchen_period_summary")) {
        const sold = sales.filter((s) =>
          inRange(s.day, body.p_from, body.p_to),
        );
        const spent = expenses.filter((e) =>
          inRange(e.day, body.p_from, body.p_to),
        );
        const soldMinor = sold.reduce((n, s) => n + s.price, 0);
        const cost = sold.reduce((n, s) => n + s.cost, 0);
        const expensesMinor = spent.reduce((n, e) => n + e.amount, 0);
        return jsonResponse({
          soldMinor,
          dishesSold: sold.length,
          ingredientsCostMinor: cost,
          expensesMinor,
          boughtMinor: 0,
          earnedMinor: soldMinor - cost - expensesMinor,
          reservations: 0,
        });
      }
      if (call.url.includes("kitchen_reservations")) return jsonResponse([]);
      if (call.url.includes("kitchen_stock")) return jsonResponse([]);
      if (call.url.includes("kitchen_settings")) return jsonResponse([]);
      return jsonResponse([]);
    });
    const handle = createHandler({
      auth: auth(CTX),
      fetchImpl,
      now: () => NOW,
    });
    const get = async (path: string) =>
      (await (await handle(req(path), env)).json()) as {
        summary: Summary;
      };
    const post = (path: string, body: unknown) =>
      handle(
        new Request(`https://owner.example${path}`, {
          method: "POST",
          headers: { origin: ORIGIN },
          body: JSON.stringify(body),
        }),
        env,
      );

    expect((await get("/kitchen/today")).summary.earnedMinor).toBe(0);
    expect((await get("/kitchen/month")).summary.soldMinor).toBe(0);

    expect((await post("/kitchen/sales", { dishId: D1 })).status).toBe(200);
    expect((await post("/kitchen/sales", { dishId: D1 })).status).toBe(200);
    expect(
      (
        await post("/kitchen/expenses", {
          kind: "luz",
          amountMinor: 700,
          spentOn: "2026-12-15",
        })
      ).status,
    ).toBe(200);

    // Hoy: vendí 2×1200 = 2400, ingredientes 1000, gasto 700 → gané 700.
    const day = (await get("/kitchen/today")).summary;
    expect(day.soldMinor).toBe(2400);
    expect(day.earnedMinor).toBe(700);
    // Mes de diciembre: las mismas cifras, sin escribir nada más.
    const month = (await get("/kitchen/month?month=2026-12")).summary;
    expect(month).toMatchObject({
      soldMinor: 2400,
      expensesMinor: 700,
      earnedMinor: 700,
    });
  });
});
