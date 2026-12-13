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
          },
        },
      ],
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

  it("prueba de conexión: un gasto grande pone el plato en rojo y al borrarlo vuelve a verde", async () => {
    // Una «base de datos» mínima en memoria: gastos del mes + lo demás fijo.
    let expenses: { id: string; kind: string; amount_minor: number }[] = [];
    const { fetchImpl } = fakeFetch((call) => {
      const method = call.init?.method ?? "GET";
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
});
