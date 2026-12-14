import { afterEach, describe, expect, it, vi } from "vitest";
import type { createAuth, OwnerContext } from "./auth.js";
import type { OwnerApiEnv } from "./env.js";
import { fakeFetch, jsonResponse } from "./fake-fetch.js";
import { createHandler } from "./index.js";

const ORIGIN = "https://panel.example";
const env: OwnerApiEnv = {
  SUPABASE_URL: "https://proj.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "k".repeat(32),
  OWNER_PANEL_ORIGINS: ORIGIN,
};
const T = "11111111-1111-4111-8111-111111111111";
const OTHER = "99999999-9999-4999-8999-999999999999";
const ID = "33333333-3333-4333-8333-333333333333";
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

function req(method: string, path: string, body?: unknown): Request {
  return new Request(`https://owner.example${path}`, {
    method,
    headers: { origin: ORIGIN },
    ...(body === undefined
      ? {}
      : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
}

afterEach(() => vi.restoreAllMocks());

describe("kitchen routes", () => {
  it("POST /kitchen/ingredients ignores a tenant_id in the body", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse([
        {
          id: ID,
          name: "Harina",
          unit: "kg",
          price_minor: 120,
          updated_at: UPDATED,
        },
      ]),
    );
    const res = await createHandler({ auth: auth(CTX), fetchImpl })(
      req("POST", "/kitchen/ingredients", {
        name: "Harina",
        unit: "kg",
        priceMinor: 120,
        tenant_id: OTHER,
        tenantId: OTHER,
      }),
      env,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe(ORIGIN);
    const sent = JSON.parse(String(calls[0]!.init?.body)) as Record<
      string,
      unknown
    >;
    expect(sent["tenant_id"]).toBe(T);
    expect(sent).not.toHaveProperty("tenantId");
  });

  it("a bad body is 400 with the field; not JSON is invalid_body", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse([]));
    const handle = createHandler({ auth: auth(CTX), fetchImpl });
    const res = await handle(
      req("POST", "/kitchen/ingredients", {
        name: "Sal",
        unit: "g",
        priceMinor: 1,
      }),
      env,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "invalid_kitchen",
      field: "unit",
    });
    const res2 = await handle(req("POST", "/kitchen/dishes", "{nope"), env);
    expect(await res2.json()).toEqual({ error: "invalid_body" });
    expect(calls).toHaveLength(0);
  });

  it("an :id that is not a UUID is 404 and nothing is queried", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse([]));
    const handle = createHandler({ auth: auth(CTX), fetchImpl });
    const cases: [string, string][] = [
      ["/kitchen/ingredients/abc", "ingredient_not_found"],
      ["/kitchen/dishes/1%20or%201=1", "dish_not_found"],
      ["/kitchen/expenses/summary", "expense_not_found"],
    ];
    for (const [path, code] of cases) {
      const res = await handle(req("DELETE", path), env);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: code });
    }
    expect(calls).toHaveLength(0);
  });

  it("DELETE an ingredient in use → 409 with a Spanish message", async () => {
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse({ status: "in_use", dishes: ["Pizza", "Pan"] }),
    );
    const res = await createHandler({ auth: auth(CTX), fetchImpl })(
      req("DELETE", `/kitchen/ingredients/${ID}`),
      env,
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "ingredient_in_use",
      message:
        "No se puede borrar: este ingrediente se usa en Pizza y Pan. Quítalo de esos platos primero.",
    });
  });

  it("PUT /kitchen/dishes/:id saves the lines with the session's tenant", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse({ status: "saved", id: ID, updated_at: UPDATED }),
    );
    const res = await createHandler({ auth: auth(CTX), fetchImpl })(
      req("PUT", `/kitchen/dishes/${ID.toUpperCase()}`, {
        name: "Pizza",
        salePriceMinor: 900,
        items: [{ ingredientId: OTHER, quantity: 0.2 }],
      }),
      env,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      status: "saved",
      id: ID,
      updatedAt: UPDATED,
    });
    const sent = JSON.parse(String(calls[0]!.init?.body)) as Record<
      string,
      unknown
    >;
    expect(sent["p_tenant"]).toBe(T);
    expect(sent["p_id"]).toBe(ID);
  });

  it("GET /kitchen/expenses/summary uses this month in the business timezone", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse([{ kind: "agua", amount_minor: 1500 }]),
    );
    // 2027-01-01 03:00 UTC is still 31 December in Guayaquil.
    const res = await createHandler({
      auth: auth(CTX),
      fetchImpl,
      now: () => Date.UTC(2027, 0, 1, 3),
    })(req("GET", "/kitchen/expenses/summary"), env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      month: "2026-12",
      totals: { luz: 0, agua: 1500, gas: 0, nominas: 0, otros: 0 },
      totalMinor: 1500,
    });
    expect(calls[0]!.url).toContain(
      "spent_on=gte.2026-12-01&spent_on=lt.2027-01-01",
    );
  });

  it("GET /kitchen/expenses?month=bad is 400 invalid_month", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse([]));
    const res = await createHandler({ auth: auth(CTX), fetchImpl })(
      req("GET", "/kitchen/expenses?month=2026-13"),
      env,
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_month" });
    expect(calls).toHaveLength(0);
  });

  it("PUT /kitchen/settings rejects anything but a whole number 1…1 000 000", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse([]));
    const handle = createHandler({ auth: auth(CTX), fetchImpl });
    for (const bad of [0, 1.5, "900", 1_000_001, null]) {
      const res = await handle(
        req("PUT", "/kitchen/settings", { monthlyDishesEstimate: bad }),
        env,
      );
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: "invalid_kitchen",
        field: "monthlyDishesEstimate",
      });
    }
    expect(calls).toHaveLength(0);
  });

  it("PUT then GET /kitchen/settings keep the estimate for the session's tenant", async () => {
    const { fetchImpl, calls } = fakeFetch((call) =>
      jsonResponse(
        call.init?.method === "POST"
          ? [{ monthly_dishes_estimate: 900 }]
          : [{ monthly_dishes_estimate: 900 }],
      ),
    );
    const handle = createHandler({ auth: auth(CTX), fetchImpl });
    const put = await handle(
      req("PUT", "/kitchen/settings", {
        monthlyDishesEstimate: 900,
        tenant_id: OTHER,
      }),
      env,
    );
    expect(put.status).toBe(200);
    expect(await put.json()).toEqual({ monthlyDishesEstimate: 900 });
    const sent = JSON.parse(String(calls[0]!.init?.body)) as Record<
      string,
      unknown
    >;
    expect(sent["tenant_id"]).toBe(T);
    expect(calls[0]!.url).toContain("on_conflict=tenant_id");
    const get = await handle(req("GET", "/kitchen/settings"), env);
    expect(await get.json()).toEqual({ monthlyDishesEstimate: 900 });
  });

  it("GET /kitchen/settings with no row → null", async () => {
    const { fetchImpl } = fakeFetch(() => jsonResponse([]));
    const res = await createHandler({ auth: auth(CTX), fetchImpl })(
      req("GET", "/kitchen/settings"),
      env,
    );
    expect(await res.json()).toEqual({ monthlyDishesEstimate: null });
  });

  it("read-only: PUT /kitchen/settings is 403", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse([]));
    const res = await createHandler({
      auth: auth({ ...CTX, readOnly: true }),
      fetchImpl,
    })(req("PUT", "/kitchen/settings", { monthlyDishesEstimate: 900 }), env);
    expect(res.status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  /** Respuestas por tabla para /kitchen/verdicts. `expenses` = gastos por mes `YYYY-MM`. */
  function kitchenFake(opts: {
    estimate: number | null;
    expenses: Record<string, number>;
    price?: number;
    lastMonthSales?: { qty: number }[];
  }) {
    return fakeFetch((call) => {
      if (call.url.includes("kitchen_settings")) {
        return jsonResponse(
          opts.estimate === null
            ? []
            : [{ monthly_dishes_estimate: opts.estimate }],
        );
      }
      if (call.url.includes("kitchen_ingredients")) {
        return jsonResponse([
          {
            id: OTHER,
            name: "Harina",
            unit: "kg",
            price_minor: 500,
            updated_at: UPDATED,
          },
        ]);
      }
      if (call.url.includes("kitchen_dishes")) {
        return jsonResponse([
          {
            id: ID,
            name: "Pizza",
            sale_price_minor: opts.price ?? 1200,
            updated_at: UPDATED,
            kitchen_dish_items: [{ ingredient_id: OTHER, quantity: 1 }],
          },
        ]);
      }
      if (call.url.includes("kitchen_sales")) {
        return jsonResponse(opts.lastMonthSales ?? []);
      }
      if (call.url.includes("kitchen_expenses")) {
        const month = Object.keys(opts.expenses).find((m) =>
          call.url.includes(`spent_on=gte.${m}-01`),
        );
        return jsonResponse(
          month === undefined
            ? []
            : [{ kind: "luz", amount_minor: opts.expenses[month]! }],
        );
      }
      throw new Error(`unexpected ${call.url}`);
    });
  }
  const verdictsAt = Date.UTC(2026, 11, 15, 12);

  it("GET /kitchen/verdicts: 30000 de gastos y 1000 platos al mes → verde, reparto 30", async () => {
    const { fetchImpl } = kitchenFake({
      estimate: 1000,
      expenses: { "2026-12": 30000 },
    });
    const res = await createHandler({
      auth: auth(CTX),
      fetchImpl,
      now: () => verdictsAt,
    })(req("GET", "/kitchen/verdicts"), env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      fixedCostsMinor: 30000,
      dishesPerMonth: 1000,
      askEstimate: false,
      dishes: [
        {
          id: ID,
          name: "Pizza",
          salePriceMinor: 1200,
          verdict: {
            light: "verde",
            ingredientsMinor: 500,
            shareMinor: 30,
            leavesMinor: 670,
            suggestedMinor: null,
            missingPrice: null,
          },
        },
      ],
    });
  });

  it("GET /kitchen/verdicts: con aprovecho 50 % el coste sube; sin precio avisa cuál falta", async () => {
    const base = kitchenFake({ estimate: 1000, expenses: {} });
    const yieldFetch = fakeFetch((call) => {
      if (call.url.includes("kitchen_ingredients")) {
        return jsonResponse([
          {
            id: OTHER,
            name: "Harina",
            unit: "kg",
            price_minor: 500,
            yield_pct: 50,
            buy_at: null,
            updated_at: UPDATED,
          },
          {
            id: ID,
            name: "Huevos",
            unit: "ud",
            price_minor: null,
            yield_pct: 100,
            buy_at: null,
            updated_at: UPDATED,
          },
        ]);
      }
      if (call.url.includes("kitchen_dishes")) {
        return jsonResponse([
          {
            id: ID,
            name: "Pizza",
            sale_price_minor: 5000,
            updated_at: UPDATED,
            kitchen_dish_items: [
              { ingredient_id: OTHER, quantity: 1 },
              { ingredient_id: ID, quantity: 2 },
            ],
          },
        ]);
      }
      return base.fetchImpl(call.url, call.init);
    });
    const res = await createHandler({
      auth: auth(CTX),
      fetchImpl: yieldFetch.fetchImpl,
      now: () => verdictsAt,
    })(req("GET", "/kitchen/verdicts"), env);
    const body = (await res.json()) as {
      dishes: {
        verdict: {
          ingredientsMinor: number;
          missingPrice: string | null;
          light: string;
          suggestedMinor: number | null;
        };
      }[];
    };
    expect(body.dishes[0]!.verdict).toMatchObject({
      ingredientsMinor: 1000,
      missingPrice: "Huevos",
      light: "amarillo",
      suggestedMinor: null,
    });
  });

  it("GET /kitchen/verdicts sin estimación → askEstimate y reparto 0", async () => {
    const { fetchImpl } = kitchenFake({
      estimate: null,
      expenses: { "2026-12": 30000 },
    });
    const res = await createHandler({
      auth: auth(CTX),
      fetchImpl,
      now: () => verdictsAt,
    })(req("GET", "/kitchen/verdicts"), env);
    const body = (await res.json()) as {
      askEstimate: boolean;
      dishesPerMonth: number | null;
      dishes: { verdict: { shareMinor: number } }[];
    };
    expect(body.askEstimate).toBe(true);
    expect(body.dishesPerMonth).toBeNull();
    expect(body.dishes[0]!.verdict.shareMinor).toBe(0);
  });

  it("GET /kitchen/verdicts: el día 1 sin gastos usa el mes anterior (no todo verde)", async () => {
    const { fetchImpl } = kitchenFake({
      estimate: 10,
      expenses: { "2026-11": 50000 },
    });
    const res = await createHandler({
      auth: auth(CTX),
      fetchImpl,
      now: () => Date.UTC(2026, 11, 1, 12),
    })(req("GET", "/kitchen/verdicts"), env);
    const body = (await res.json()) as {
      fixedCostsMinor: number;
      dishes: { verdict: { light: string; shareMinor: number } }[];
    };
    expect(body.fixedCostsMinor).toBe(50000);
    expect(body.dishes[0]!.verdict).toMatchObject({
      light: "rojo",
      shareMinor: 5000,
    });
  });

  it("GET /kitchen/verdicts: con ventas el mes anterior usa esas, no la estimación", async () => {
    const { fetchImpl, calls } = kitchenFake({
      estimate: 1000,
      expenses: { "2026-12": 30000 },
      lastMonthSales: [{ qty: 10 }, { qty: 5 }],
    });
    const res = await createHandler({
      auth: auth(CTX),
      fetchImpl,
      now: () => verdictsAt,
    })(req("GET", "/kitchen/verdicts"), env);
    const body = (await res.json()) as {
      dishesPerMonth: number;
      askEstimate: boolean;
      dishes: { verdict: { shareMinor: number } }[];
    };
    expect(body.dishesPerMonth).toBe(15);
    expect(body.askEstimate).toBe(false);
    expect(body.dishes[0]!.verdict.shareMinor).toBe(2000);
    const salesCall = calls.find((c) => c.url.includes("kitchen_sales"))!;
    expect(salesCall.url).toContain("sold_on=gte.2026-11-01");
    expect(salesCall.url).toContain("sold_on=lt.2026-12-01");
  });

  it("prueba de conexión: un gasto grande pone el plato en rojo y al borrarlo vuelve a verde", async () => {
    // Una «base de datos» mínima en memoria: gastos del mes + lo demás fijo.
    let expenses: { id: string; kind: string; amount_minor: number }[] = [];
    const { fetchImpl } = fakeFetch((call) => {
      const method = call.init?.method ?? "GET";
      if (call.url.includes("kitchen_sales")) return jsonResponse([]);
      if (call.url.includes("kitchen_settings")) {
        return jsonResponse([{ monthly_dishes_estimate: 10 }]);
      }
      if (call.url.includes("kitchen_ingredients")) {
        return jsonResponse([
          {
            id: OTHER,
            name: "Harina",
            unit: "kg",
            price_minor: 500,
            updated_at: UPDATED,
          },
        ]);
      }
      if (call.url.includes("kitchen_dishes")) {
        return jsonResponse([
          {
            id: ID,
            name: "Pizza",
            sale_price_minor: 1200,
            updated_at: UPDATED,
            kitchen_dish_items: [{ ingredient_id: OTHER, quantity: 1 }],
          },
        ]);
      }
      if (call.url.includes("kitchen_expenses")) {
        if (method === "POST") {
          const body = JSON.parse(String(call.init?.body)) as {
            kind: string;
            amount_minor: number;
          };
          expenses.push({
            id: ID,
            kind: body.kind,
            amount_minor: body.amount_minor,
          });
          return jsonResponse([
            {
              id: ID,
              kind: body.kind,
              amount_minor: body.amount_minor,
              spent_on: "2026-12-15",
              note: null,
              updated_at: UPDATED,
            },
          ]);
        }
        if (method === "DELETE") {
          const gone = expenses;
          expenses = [];
          return jsonResponse(gone.map((e) => ({ id: e.id })));
        }
        return call.url.includes("spent_on=gte.2026-12-01")
          ? jsonResponse(
              expenses.map(({ kind, amount_minor }) => ({
                kind,
                amount_minor,
              })),
            )
          : jsonResponse([]);
      }
      throw new Error(`unexpected ${call.url}`);
    });
    const handle = createHandler({
      auth: auth(CTX),
      fetchImpl,
      now: () => verdictsAt,
    });
    const verdict = async () => {
      const res = await handle(req("GET", "/kitchen/verdicts"), env);
      const body = (await res.json()) as {
        dishes: { verdict: { light: string; suggestedMinor: number | null } }[];
      };
      return body.dishes[0]!.verdict;
    };

    expect((await verdict()).light).toBe("verde");

    const add = await handle(
      req("POST", "/kitchen/expenses", {
        kind: "luz",
        amountMinor: 50000,
        spentOn: "2026-12-15",
      }),
      env,
    );
    expect(add.status).toBe(200);
    const red = await verdict();
    expect(red.light).toBe("rojo");
    expect(red.suggestedMinor).not.toBeNull();

    const del = await handle(req("DELETE", `/kitchen/expenses/${ID}`), env);
    expect(del.status).toBe(200);
    expect((await verdict()).light).toBe("verde");
  });

  it("read-only: every kitchen write is 403 before anything is queried", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse([]));
    const handle = createHandler({
      auth: auth({ ...CTX, readOnly: true }),
      fetchImpl,
    });
    const writes: [string, string][] = [
      ["POST", "/kitchen/ingredients"],
      ["PUT", `/kitchen/ingredients/${ID}`],
      ["DELETE", `/kitchen/ingredients/${ID}`],
      ["POST", "/kitchen/dishes"],
      ["PUT", `/kitchen/dishes/${ID}`],
      ["DELETE", `/kitchen/dishes/${ID}`],
      ["POST", "/kitchen/expenses"],
      ["PUT", `/kitchen/expenses/${ID}`],
      ["DELETE", `/kitchen/expenses/${ID}`],
      ["POST", "/kitchen/purchases"],
      ["POST", "/kitchen/purchases/batch"],
      ["POST", "/kitchen/stock/count"],
      ["PUT", `/kitchen/ingredients/${ID}/min`],
      ["POST", "/kitchen/sales"],
      ["DELETE", `/kitchen/sales/${ID}`],
    ];
    for (const [method, path] of writes) {
      const res = await handle(req(method, path, {}), env);
      expect(res.status).toBe(403);
    }
    expect(calls).toHaveLength(0);
  });

  describe("reservations", () => {
    /** Una «base» mínima: guarda la reserva que crean las funciones y la devuelve al leer. */
    function reservationDb() {
      const store = new Map<string, Record<string, unknown>>();
      const fake = fakeFetch((call) => {
        const body = call.init?.body ? JSON.parse(String(call.init.body)) : {};
        if (call.url.includes("/rpc/save_kitchen_reservation")) {
          store.set(ID, {
            id: ID,
            name: body.p_name,
            phone: body.p_phone,
            day: body.p_day,
            time: body.p_time,
            people: body.p_people,
            status: "confirmada",
            note: body.p_note,
            source: body.p_source,
          });
          return jsonResponse({ status: "saved", id: ID });
        }
        if (call.url.includes("/rpc/set_kitchen_reservation_status")) {
          const row = store.get(body.p_id);
          if (!row) return jsonResponse({ status: "not_found" });
          row["status"] = body.p_status;
          return jsonResponse({ status: "saved", id: body.p_id });
        }
        if (call.url.includes("kitchen_reservations")) {
          const day = /day=eq\.([\d-]+)/.exec(call.url)?.[1];
          return jsonResponse(
            [...store.values()].filter((r) => r["day"] === day),
          );
        }
        throw new Error(`unexpected ${call.url}`);
      });
      return fake;
    }
    const body = {
      name: "Ana",
      phone: "600 111 222",
      day: "2026-12-14",
      time: "21:00",
      people: 4,
    };

    it("prueba de conexión: crear → «Llegó» → el día la devuelve con ese estado", async () => {
      const { fetchImpl } = reservationDb();
      const handle = createHandler({ auth: auth(CTX), fetchImpl });
      const created = await handle(
        req("POST", "/kitchen/reservations", body),
        env,
      );
      expect(created.status).toBe(200);
      const put = await handle(
        req("PUT", `/kitchen/reservations/${ID}/status`, { status: "llego" }),
        env,
      );
      expect(put.status).toBe(200);
      const day = await handle(
        req("GET", "/kitchen/reservations?day=2026-12-14"),
        env,
      );
      expect(await day.json()).toEqual({
        day: "2026-12-14",
        reservations: [
          {
            id: ID,
            name: "Ana",
            phone: "600111222",
            day: "2026-12-14",
            time: "21:00",
            people: 4,
            status: "llego",
            note: null,
            source: "panel",
          },
        ],
      });
      const other = await handle(
        req("GET", "/kitchen/reservations?day=2026-12-15"),
        env,
      );
      expect(
        ((await other.json()) as { reservations: unknown[] }).reservations,
      ).toEqual([]);
    });

    it("people 0 and 51 and time 9:5 are 400 with the field", async () => {
      const { fetchImpl, calls } = reservationDb();
      const handle = createHandler({ auth: auth(CTX), fetchImpl });
      for (const [patch, field] of [
        [{ people: 0 }, "people"],
        [{ people: 51 }, "people"],
        [{ time: "9:5" }, "time"],
      ] as const) {
        const res = await handle(
          req("POST", "/kitchen/reservations", { ...body, ...patch }),
          env,
        );
        expect(res.status).toBe(400);
        expect(await res.json()).toMatchObject({
          error: "invalid_kitchen",
          field,
        });
      }
      expect(calls).toHaveLength(0);
    });

    it("without ?day the day is the business's (31 Dec 23:30 UTC → 1 Jan in Madrid)", async () => {
      const { fetchImpl, calls } = reservationDb();
      const res = await createHandler({
        auth: auth({ ...CTX, timezone: "Europe/Madrid" }),
        fetchImpl,
        now: () => Date.UTC(2026, 11, 31, 23, 30),
      })(req("GET", "/kitchen/reservations"), env);
      expect(await res.json()).toEqual({ day: "2027-01-01", reservations: [] });
      expect(calls[0]!.url).toContain("day=eq.2027-01-01");
    });

    it("days: suma reservas y personas por día, sin canceladas, con hoy del negocio", async () => {
      const { fetchImpl, calls } = fakeFetch(() =>
        jsonResponse([
          { day: "2026-12-14", people: 4, status: "confirmada" },
          { day: "2026-12-14", people: 2, status: "llego" },
          { day: "2026-12-14", people: 9, status: "cancelada" },
          { day: "2026-12-16", people: 6, status: "pendiente" },
        ]),
      );
      const res = await createHandler({
        auth: auth({ ...CTX, timezone: "Europe/Madrid" }),
        fetchImpl,
        now: () => Date.UTC(2026, 11, 31, 23, 30),
      })(
        req("GET", "/kitchen/reservations/days?from=2026-12-14&to=2026-12-20"),
        env,
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        today: "2027-01-01",
        days: [
          { day: "2026-12-14", reservations: 2, people: 6 },
          { day: "2026-12-16", reservations: 1, people: 6 },
        ],
      });
      const url = calls[0]!.url;
      expect(url).toContain(`tenant_id=eq.${CTX.tenantId}`);
      expect(url).toContain("day=gte.2026-12-14");
      expect(url).toContain("day=lte.2026-12-20");
      expect(url).toContain("status=neq.cancelada");
    });

    it("days: con más de 1000 reservas pide por páginas y las suma todas", async () => {
      const page = (n: number, day: string) =>
        Array.from({ length: n }, () => ({
          day,
          people: 2,
          status: "confirmada",
        }));
      const { fetchImpl, calls } = fakeFetch((call) =>
        jsonResponse(
          call.url.includes("offset=1000")
            ? page(5, "2026-12-15")
            : page(1000, "2026-12-14"),
        ),
      );
      const res = await createHandler({
        auth: auth(CTX),
        fetchImpl,
        now: () => Date.UTC(2026, 11, 14, 12),
      })(
        req("GET", "/kitchen/reservations/days?from=2026-12-14&to=2026-12-20"),
        env,
      );
      expect(await res.json()).toEqual({
        today: expect.any(String),
        days: [
          { day: "2026-12-14", reservations: 1000, people: 2000 },
          { day: "2026-12-15", reservations: 5, people: 10 },
        ],
      });
      expect(calls).toHaveLength(2);
      expect(calls.every((c) => c.url.includes("limit=1000"))).toBe(true);
    });

    it("days: rango de 63 días, fechas mal o al revés son 400 sin tocar la base", async () => {
      const { fetchImpl, calls } = reservationDb();
      const handle = createHandler({ auth: auth(CTX), fetchImpl });
      for (const q of [
        "from=2026-01-01&to=2026-03-04",
        "from=ayer&to=2026-03-04",
        "from=2026-03-04&to=2026-03-01",
        "from=2026-03-01",
      ]) {
        const res = await handle(
          req("GET", `/kitchen/reservations/days?${q}`),
          env,
        );
        expect(res.status).toBe(400);
      }
      expect(calls).toHaveLength(0);
      const ok = await createHandler({
        auth: auth(CTX),
        fetchImpl: fakeFetch(() => jsonResponse([])).fetchImpl,
      })(
        req("GET", "/kitchen/reservations/days?from=2026-01-01&to=2026-03-03"),
        env,
      );
      expect(ok.status).toBe(200);
    });

    it("guest: «+34 600 11 22 33» encuentra «34600112233» y devuelve el nombre más reciente", async () => {
      const { fetchImpl, calls } = fakeFetch(() =>
        jsonResponse([
          { name: "Marta", phone: "600999999" },
          { name: "Ana López", phone: "34600112233" },
          { name: "Ana vieja", phone: "34600112233" },
        ]),
      );
      const handle = createHandler({ auth: auth(CTX), fetchImpl });
      const res = await handle(
        req(
          "GET",
          "/kitchen/reservations/guest?phone=%2B34%20600%2011%2022%2033",
        ),
        env,
      );
      expect(await res.json()).toEqual({ name: "Ana López" });
      expect(calls[0]!.url).toContain(`tenant_id=eq.${CTX.tenantId}`);
      expect(calls[0]!.url).toContain("order=created_at.desc");
      const none = await handle(
        req("GET", "/kitchen/reservations/guest?phone=611000000"),
        env,
      );
      expect(await none.json()).toEqual({ name: null });
    });

    it("guest: «600 11 22 33» encuentra «+34 600112233» guardado, y al revés", async () => {
      const stored = (phone: string) =>
        fakeFetch(() => jsonResponse([{ name: "Ana López", phone }])).fetchImpl;
      for (const [saved, typed] of [
        ["34600112233", "600112233"],
        ["600112233", "%2B34%20600112233"],
      ] as const) {
        const res = await createHandler({
          auth: auth(CTX),
          fetchImpl: stored(saved),
        })(req("GET", `/kitchen/reservations/guest?phone=${typed}`), env);
        expect(await res.json()).toEqual({ name: "Ana López" });
      }
    });

    it("guest: teléfono corto o ausente no consulta y devuelve name null", async () => {
      const { fetchImpl, calls } = reservationDb();
      const handle = createHandler({ auth: auth(CTX), fetchImpl });
      for (const q of ["", "?phone=12"]) {
        const res = await handle(
          req("GET", `/kitchen/reservations/guest${q}`),
          env,
        );
        expect(await res.json()).toEqual({ name: null });
      }
      expect(calls).toHaveLength(0);
    });

    it("a bad id or day is 404 / 400 and never reaches the database", async () => {
      const { fetchImpl, calls } = reservationDb();
      const handle = createHandler({ auth: auth(CTX), fetchImpl });
      expect(
        (await handle(req("PUT", "/kitchen/reservations/nope", body), env))
          .status,
      ).toBe(404);
      expect(
        (await handle(req("GET", "/kitchen/reservations?day=ayer"), env))
          .status,
      ).toBe(400);
      expect(calls).toHaveLength(0);
    });
  });

  describe("inventory", () => {
    const DISH = "55555555-5555-4555-8555-555555555555";
    const ING = "44444444-4444-4444-8444-444444444444";
    /** «Base» mínima: ingredientes, lotes y ventas; imita las tres funciones SQL. */
    function inventoryDb(opts: { min?: number | null } = {}) {
      let price = 100;
      let min: number | null = opts.min ?? null;
      const lots: { id: string; quantity: number; remaining: number }[] = [];
      const sales = new Map<string, { draws: [string, number][] }>();
      let n = 0;
      const onHand = () => lots.reduce((a, l) => a + l.remaining, 0);
      const fake = fakeFetch((call) => {
        const method = call.init?.method ?? "GET";
        const body = call.init?.body ? JSON.parse(String(call.init.body)) : {};
        if (call.url.includes("/rpc/record_kitchen_purchase")) {
          lots.push({
            id: `lot-${++n}`,
            quantity: body.p_quantity,
            remaining: body.p_quantity,
          });
          price = Math.round(body.p_total_minor / body.p_quantity);
          return jsonResponse({ status: "saved", id: `lot-${n}` });
        }
        if (call.url.includes("/rpc/sell_kitchen_dish")) {
          let need = 0.5 * body.p_qty;
          const draws: [string, number][] = [];
          for (const l of lots) {
            const take = Math.min(need, l.remaining);
            if (take > 0) {
              l.remaining -= take;
              need -= take;
              draws.push([l.id, take]);
            }
          }
          const id = `66666666-6666-4666-8666-${String(++n).padStart(12, "0")}`;
          sales.set(id, { draws });
          return jsonResponse({
            status: "sold",
            sale_id: id,
            shortage:
              need > 0 && lots.length > 0
                ? [{ ingredient: "Arroz", missing: need }]
                : [],
          });
        }
        if (call.url.includes("/rpc/undo_kitchen_sale")) {
          const sale = sales.get(body.p_sale);
          if (!sale) return jsonResponse({ status: "not_found" });
          for (const [lot, q] of sale.draws) {
            lots.find((l) => l.id === lot)!.remaining += q;
          }
          sales.delete(body.p_sale);
          return jsonResponse({ status: "undone" });
        }
        if (call.url.includes("kitchen_stock")) {
          return jsonResponse([
            {
              ingredient_id: ING,
              tracked: lots.length > 0,
              on_hand: onHand(),
            },
          ]);
        }
        if (call.url.includes("kitchen_ingredients")) {
          if (method === "PATCH") {
            min = body.min_quantity;
            return jsonResponse([{ id: ING }]);
          }
          return jsonResponse([
            {
              id: ING,
              name: "Arroz",
              unit: "kg",
              price_minor: price,
              min_quantity: min,
              updated_at: UPDATED,
            },
          ]);
        }
        if (call.url.includes("kitchen_dishes")) {
          return jsonResponse([
            {
              id: DISH,
              name: "Paella",
              sale_price_minor: 1200,
              updated_at: UPDATED,
              kitchen_dish_items: [{ ingredient_id: ING, quantity: 0.5 }],
            },
          ]);
        }
        if (call.url.includes("kitchen_settings")) {
          return jsonResponse([{ monthly_dishes_estimate: 10 }]);
        }
        if (call.url.includes("kitchen_expenses")) return jsonResponse([]);
        if (call.url.includes("kitchen_sales")) return jsonResponse([]);
        throw new Error(`unexpected ${method} ${call.url}`);
      });
      return { ...fake, lots, onHand };
    }
    const at = Date.UTC(2026, 11, 15, 12);
    const run = (fetchImpl: typeof fetch) =>
      createHandler({ auth: auth(CTX), fetchImpl, now: () => at });

    it("POST /kitchen/sales with qty 0 is 400 and never reaches the database", async () => {
      const { fetchImpl, calls } = inventoryDb();
      const res = await run(fetchImpl)(
        req("POST", "/kitchen/sales", { dishId: DISH, qty: 0 }),
        env,
      );
      expect(res.status).toBe(400);
      expect(calls).toHaveLength(0);
    });

    it("POST /kitchen/purchases sends the business day and the tenant from the session", async () => {
      const { fetchImpl, calls } = inventoryDb();
      const res = await run(fetchImpl)(
        req("POST", "/kitchen/purchases", {
          ingredientId: ING,
          quantity: 5,
          totalMinor: 1000,
          tenant_id: OTHER,
        }),
        env,
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ id: "lot-1" });
      expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
        p_tenant: T,
        p_ingredient: ING,
        p_quantity: 5,
        p_total_minor: 1000,
        p_day: "2026-12-15",
      });
    });

    it("POST /kitchen/purchases/batch sends every line with the session tenant and business day", async () => {
      const { fetchImpl, calls } = fakeFetch(() =>
        jsonResponse({ status: "saved", ids: ["l1", "l2"] }),
      );
      const res = await run(fetchImpl)(
        req("POST", "/kitchen/purchases/batch", {
          items: [
            { ingredientId: ING, quantity: 5, totalMinor: 1000 },
            { ingredientId: ING, quantity: 2, totalMinor: null },
          ],
          tenant_id: OTHER,
        }),
        env,
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ids: ["l1", "l2"] });
      expect(calls[0]!.url).toContain("/rpc/record_kitchen_purchases");
      expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
        p_tenant: T,
        p_items: [
          { ingredient_id: ING, quantity: 5, total_minor: 1000 },
          { ingredient_id: ING, quantity: 2, total_minor: null },
        ],
        p_day: "2026-12-15",
      });
    });

    it("a batch with an ingredient of another business is 404 ingredient_not_found", async () => {
      const { fetchImpl } = fakeFetch(() =>
        jsonResponse({ status: "not_found" }),
      );
      const res = await run(fetchImpl)(
        req("POST", "/kitchen/purchases/batch", {
          items: [{ ingredientId: ING, quantity: 1, totalMinor: 1 }],
        }),
        env,
      );
      expect(res.status).toBe(404);
      expect(((await res.json()) as { error: string }).error).toBe(
        "ingredient_not_found",
      );
    });

    it("POST /kitchen/stock/count sends the counts to the RPC", async () => {
      const { fetchImpl, calls } = fakeFetch(() =>
        jsonResponse({ status: "saved" }),
      );
      const res = await run(fetchImpl)(
        req("POST", "/kitchen/stock/count", {
          counts: [{ ingredientId: ING, quantity: 3 }],
        }),
        env,
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ status: "saved" });
      expect(calls[0]!.url).toContain("/rpc/count_kitchen_stock");
      expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
        p_tenant: T,
        p_counts: [{ ingredient_id: ING, quantity: 3 }],
        p_day: "2026-12-15",
      });
    });

    it("a purchase for another business's ingredient is 404", async () => {
      const { fetchImpl } = fakeFetch(() =>
        jsonResponse({ status: "not_found" }),
      );
      const res = await run(fetchImpl)(
        req("POST", "/kitchen/purchases", {
          ingredientId: ING,
          quantity: 1,
          totalMinor: 100,
        }),
        env,
      );
      expect(res.status).toBe(404);
    });

    it("GET /kitchen/stock marks toBuy: below the minimum, below one serving, or fine", async () => {
      const stock = async (
        onHand: number,
        min: number | null,
        tracked = true,
      ) => {
        const { fetchImpl } = fakeFetch((call) => {
          if (call.url.includes("kitchen_stock")) {
            return jsonResponse([
              { ingredient_id: ING, tracked, on_hand: onHand },
            ]);
          }
          if (call.url.includes("kitchen_ingredients")) {
            return jsonResponse([
              {
                id: ING,
                name: "Arroz",
                unit: "kg",
                price_minor: 100,
                min_quantity: min,
                updated_at: UPDATED,
              },
            ]);
          }
          return jsonResponse([
            {
              id: DISH,
              name: "Paella",
              sale_price_minor: 1200,
              updated_at: UPDATED,
              kitchen_dish_items: [{ ingredient_id: ING, quantity: 0.5 }],
            },
          ]);
        });
        const res = await run(fetchImpl)(req("GET", "/kitchen/stock"), env);
        const body = (await res.json()) as { items: Record<string, unknown>[] };
        return body.items[0]!;
      };
      expect(await stock(0.4, 0.5)).toMatchObject({
        name: "Arroz",
        onHand: 0.4,
        minQuantity: 0.5,
        toBuy: true,
      });
      expect(await stock(0.4, null)).toMatchObject({ toBuy: true });
      expect(await stock(2, null)).toMatchObject({ toBuy: false });
      expect(await stock(0, null, false)).toMatchObject({
        tracked: false,
        toBuy: false,
      });
    });

    it("PUT /kitchen/ingredients/:id/min saves or clears it; unknown id is 404", async () => {
      const db = inventoryDb();
      const handle = run(db.fetchImpl);
      const res = await handle(
        req("PUT", `/kitchen/ingredients/${ING}/min`, { minQuantity: 2 }),
        env,
      );
      expect(res.status).toBe(200);
      const sent = db.calls.find((c) => c.init?.method === "PATCH")!;
      expect(sent.url).toContain(`tenant_id=eq.${T}`);
      expect(JSON.parse(String(sent.init?.body))).toEqual({ min_quantity: 2 });
      const none = fakeFetch(() => jsonResponse([]));
      const miss = await run(none.fetchImpl)(
        req("PUT", `/kitchen/ingredients/${ING}/min`, { minQuantity: null }),
        env,
      );
      expect(miss.status).toBe(404);
    });

    it("GET /kitchen/sales counts today's servings per dish (business day, deleted dishes ignored)", async () => {
      const { fetchImpl, calls } = fakeFetch(() =>
        jsonResponse([
          { dish_id: DISH, qty: 2 },
          { dish_id: DISH, qty: 1 },
          { dish_id: null, qty: 4 },
        ]),
      );
      const res = await createHandler({
        auth: auth({ ...CTX, timezone: "Europe/Madrid" }),
        fetchImpl,
        now: () => Date.UTC(2026, 11, 31, 23, 30),
      })(req("GET", "/kitchen/sales"), env);
      expect(await res.json()).toEqual({
        day: "2027-01-01",
        counts: { [DISH]: 3 },
      });
      expect(calls[0]!.url).toContain("sold_on=eq.2027-01-01");
      expect(calls[0]!.url).toContain(`tenant_id=eq.${T}`);
    });

    it("DELETE /kitchen/sales/:id of an unknown sale is 404; a bad id too", async () => {
      const { fetchImpl } = fakeFetch(() =>
        jsonResponse({ status: "not_found" }),
      );
      const handle = run(fetchImpl);
      expect(
        (await handle(req("DELETE", `/kitchen/sales/${ID}`), env)).status,
      ).toBe(404);
      expect(
        (await handle(req("DELETE", "/kitchen/sales/nope"), env)).status,
      ).toBe(404);
    });

    it("prueba de conexión: Compré → semáforo → Vender ×3 → existencias bajan → Deshacer sube", async () => {
      const db = inventoryDb();
      const handle = run(db.fetchImpl);
      const get = async (path: string) =>
        (await (await handle(req("GET", path), env)).json()) as {
          dishes: { verdict: { ingredientsMinor: number } }[];
          items: { onHand: number }[];
        };

      expect(
        (await get("/kitchen/verdicts")).dishes[0]!.verdict.ingredientsMinor,
      ).toBe(50);
      const bought = await handle(
        req("POST", "/kitchen/purchases", {
          ingredientId: ING,
          quantity: 5,
          totalMinor: 1000,
        }),
        env,
      );
      expect(bought.status).toBe(200);
      // 5 kg por 10,00 → 2,00 el kilo → media ración de arroz cuesta 1,00.
      expect(
        (await get("/kitchen/verdicts")).dishes[0]!.verdict.ingredientsMinor,
      ).toBe(100);
      expect((await get("/kitchen/stock")).items[0]!.onHand).toBe(5);

      const ids: string[] = [];
      for (let i = 0; i < 3; i++) {
        const sold = await handle(
          req("POST", "/kitchen/sales", { dishId: DISH }),
          env,
        );
        expect(sold.status).toBe(200);
        const out = (await sold.json()) as {
          saleId: string;
          shortage: unknown[];
        };
        expect(out.shortage).toEqual([]);
        ids.push(out.saleId);
      }
      expect((await get("/kitchen/stock")).items[0]!.onHand).toBe(3.5);

      const undone = await handle(
        req("DELETE", `/kitchen/sales/${ids[2]}`),
        env,
      );
      expect(undone.status).toBe(200);
      expect((await get("/kitchen/stock")).items[0]!.onHand).toBe(4);
    });

    it("selling with less than a serving left answers with the shortage (sale still saved)", async () => {
      const db = inventoryDb();
      const handle = run(db.fetchImpl);
      await handle(
        req("POST", "/kitchen/purchases", {
          ingredientId: ING,
          quantity: 0.25,
          totalMinor: 50,
        }),
        env,
      );
      const res = await handle(
        req("POST", "/kitchen/sales", { dishId: DISH, qty: 1 }),
        env,
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        saleId: expect.any(String),
        shortage: [{ ingredient: "Arroz", missing: 0.25 }],
      });
    });
  });
});
