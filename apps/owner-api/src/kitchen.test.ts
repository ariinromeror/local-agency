import { afterEach, describe, expect, it, vi } from "vitest";
import type { OwnerContext } from "./auth.js";
import type { OwnerApiEnv } from "./env.js";
import { fakeFetch, jsonResponse } from "./fake-fetch.js";
import { ApiError, errorResponse } from "./http.js";
import {
  createDish,
  createExpense,
  createIngredient,
  deleteDish,
  deleteExpense,
  deleteIngredient,
  expenseSummary,
  listDishes,
  listExpenses,
  listIngredients,
  listReservations,
  saveReservation,
  setReservationStatus,
  updateDish,
  updateExpense,
  updateIngredient,
} from "./kitchen.js";

const env: OwnerApiEnv = {
  SUPABASE_URL: "https://proj.supabase.co/",
  SUPABASE_SERVICE_ROLE_KEY: "k".repeat(32),
  OWNER_PANEL_ORIGINS: "https://panel.example",
};
const T = "11111111-1111-4111-8111-111111111111";
const ID = "33333333-3333-4333-8333-333333333333";
const ING = "44444444-4444-4444-8444-444444444444";
const ctx: OwnerContext = {
  userId: "u1",
  email: "a@b.co",
  tenantId: T,
  tenantName: "Bar Sol",
  tenantSlug: "bar-sol",
  currency: "USD",
  timezone: "America/Guayaquil",
  readOnly: false,
};
const RO: OwnerContext = { ...ctx, readOnly: true };
const UPDATED = "2026-12-13T10:00:00.123456+00:00";
const ING_ROW = {
  id: ING,
  name: "Harina",
  unit: "kg",
  price_minor: 120,
  yield_pct: 100,
  buy_at: null,
  updated_at: UPDATED,
};
const EXP_ROW = {
  id: ID,
  kind: "luz",
  amount_minor: 5000,
  spent_on: "2026-12-02",
  note: null,
  updated_at: UPDATED,
};

afterEach(() => vi.restoreAllMocks());

async function failure(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ApiError);
    return e as ApiError;
  }
  throw new Error("expected a rejection");
}

const sent = (init: RequestInit | undefined) =>
  JSON.parse(String(init?.body)) as Record<string, unknown>;

describe("ingredients", () => {
  it("lists only this business, by name", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse([ING_ROW]));
    expect(await listIngredients(env, ctx, fetchImpl)).toEqual({
      ingredients: [
        {
          id: ING,
          name: "Harina",
          unit: "kg",
          priceMinor: 120,
          yieldPct: 100,
          buyAt: null,
          updatedAt: UPDATED,
        },
      ],
    });
    expect(calls[0]!.url).toContain(
      `/rest/v1/kitchen_ingredients?tenant_id=eq.${T}&`,
    );
    expect(calls[0]!.url).toContain("order=name.asc");
  });

  it("creates with the session's tenant and answers the row", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse([ING_ROW], 201));
    const out = await createIngredient(
      env,
      ctx,
      {
        name: "Harina",
        unit: "kg",
        priceMinor: 120,
        yieldPct: 100,
        buyAt: null,
      },
      fetchImpl,
    );
    expect(out.id).toBe(ING);
    expect(calls[0]!.init?.method).toBe("POST");
    expect(sent(calls[0]!.init)).toEqual({
      tenant_id: T,
      name: "Harina",
      unit: "kg",
      price_minor: 120,
      yield_pct: 100,
      buy_at: null,
    });
  });

  it("a repeated name is 409 name_in_use", async () => {
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse({ code: "23505", message: "duplicate key" }, 409),
    );
    const err = await failure(
      createIngredient(
        env,
        ctx,
        {
          name: "Harina",
          unit: "kg",
          priceMinor: 1,
          yieldPct: 100,
          buyAt: null,
        },
        fetchImpl,
      ),
    );
    expect([err.code, err.status]).toEqual(["name_in_use", 409]);
  });

  it("another database error is 503, not a leak", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse({ code: "XX000", message: "boom" }, 500),
    );
    const err = await failure(listIngredients(env, ctx, fetchImpl));
    expect([err.code, err.status]).toEqual(["service_unavailable", 503]);
  });

  it("updates filtered by tenant and id; no row is 404", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse([]));
    const err = await failure(
      updateIngredient(
        env,
        ctx,
        ING,
        {
          name: "Harina",
          unit: "kg",
          priceMinor: 130,
          yieldPct: 100,
          buyAt: null,
        },
        fetchImpl,
      ),
    );
    expect([err.code, err.status]).toEqual(["ingredient_not_found", 404]);
    expect(calls[0]!.init?.method).toBe("PATCH");
    expect(calls[0]!.url).toContain(`tenant_id=eq.${T}&id=eq.${ING}`);
    expect(sent(calls[0]!.init)["price_minor"]).toBe(130);
    expect(sent(calls[0]!.init)).not.toHaveProperty("tenant_id");
  });

  it("delete in use → 409 with the dishes in Spanish", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse({ status: "in_use", dishes: ["Pan", "Pizza", "Tarta"] }),
    );
    const err = await failure(deleteIngredient(env, ctx, ING, fetchImpl));
    expect([err.code, err.status]).toEqual(["ingredient_in_use", 409]);
    expect(errorResponse(err).body).toEqual({
      error: "ingredient_in_use",
      message:
        "No se puede borrar: este ingrediente se usa en Pan, Pizza y Tarta. Quítalo de esos platos primero.",
    });
    expect(calls[0]!.url).toContain("/rest/v1/rpc/delete_kitchen_ingredient");
    expect(sent(calls[0]!.init)).toEqual({ p_tenant: T, p_id: ING });
  });

  it("delete: one dish reads in singular; not found is 404; deleted is ok", async () => {
    let answer: unknown = { status: "in_use", dishes: ["Pizza"] };
    const { fetchImpl } = fakeFetch(() => jsonResponse(answer));
    const one = await failure(deleteIngredient(env, ctx, ING, fetchImpl));
    expect(one.userMessage).toBe(
      "No se puede borrar: este ingrediente se usa en el plato Pizza. Quítalo de ese plato primero.",
    );
    answer = { status: "not_found" };
    expect(
      (await failure(deleteIngredient(env, ctx, ING, fetchImpl))).code,
    ).toBe("ingredient_not_found");
    answer = { status: "deleted" };
    expect(await deleteIngredient(env, ctx, ING, fetchImpl)).toEqual({
      status: "deleted",
    });
  });

  it("read-only panel cannot write (nothing is sent)", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse([]));
    const input = {
      name: "Sal",
      unit: "kg" as const,
      priceMinor: 1,
      yieldPct: 100,
      buyAt: null,
    };
    for (const p of [
      createIngredient(env, RO, input, fetchImpl),
      updateIngredient(env, RO, ING, input, fetchImpl),
      deleteIngredient(env, RO, ING, fetchImpl),
      createDish(
        env,
        RO,
        { name: "X", salePriceMinor: 1, items: [] },
        fetchImpl,
      ),
      deleteDish(env, RO, ID, fetchImpl),
      deleteExpense(env, RO, ID, fetchImpl),
    ]) {
      expect((await failure(p)).code).toBe("tenant_read_only");
    }
    expect(calls).toHaveLength(0);
  });
});

describe("dishes", () => {
  it("lists dishes with their lines (embedded by the dish FK)", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse([
        {
          id: ID,
          name: "Pizza",
          sale_price_minor: 900,
          updated_at: UPDATED,
          kitchen_dish_items: [{ ingredient_id: ING, quantity: 0.25 }],
        },
      ]),
    );
    expect(await listDishes(env, ctx, fetchImpl)).toEqual({
      dishes: [
        {
          id: ID,
          name: "Pizza",
          salePriceMinor: 900,
          showOnWeb: true,
          items: [{ ingredientId: ING, quantity: 0.25 }],
          updatedAt: UPDATED,
        },
      ],
    });
    expect(calls[0]!.url).toContain(`kitchen_dishes?tenant_id=eq.${T}&`);
    expect(calls[0]!.url).toContain(
      "kitchen_dish_items!kitchen_dish_items_dish_fk(ingredient_id,quantity)",
    );
  });

  it("create sends the lines to save_kitchen_dish with p_id null", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse({ status: "saved", id: ID, updated_at: UPDATED }),
    );
    expect(
      await createDish(
        env,
        ctx,
        {
          name: "Pizza",
          salePriceMinor: 900,
          items: [{ ingredientId: ING, quantity: 0.25 }],
        },
        fetchImpl,
      ),
    ).toEqual({
      status: "saved",
      id: ID,
      updatedAt: UPDATED,
      webChanged: true,
    });
    expect(calls[0]!.url).toContain("/rest/v1/rpc/save_kitchen_dish");
    expect(sent(calls[0]!.init)).toEqual({
      p_tenant: T,
      p_id: null,
      p_name: "Pizza",
      p_sale_price_minor: 900,
      p_items: [{ ingredient_id: ING, quantity: 0.25 }],
    });
  });

  it("maps the database answers to errors", async () => {
    const input = { name: "Pizza", salePriceMinor: 900, items: [] };
    const cases: [string, string, number][] = [
      ["not_found", "dish_not_found", 404],
      ["name_in_use", "name_in_use", 409],
      ["ingredient_not_found", "ingredient_not_found", 400],
    ];
    for (const [status, code, http] of cases) {
      const { fetchImpl } = fakeFetch(() => jsonResponse({ status }));
      const err = await failure(updateDish(env, ctx, ID, input, fetchImpl));
      expect([err.code, err.status]).toEqual([code, http]);
    }
  });

  it("delete filters by tenant and id; no row is 404", async () => {
    let rows: unknown[] = [{ id: ID }];
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse(rows));
    expect(await deleteDish(env, ctx, ID, fetchImpl)).toEqual({
      status: "deleted",
    });
    expect(calls[0]!.init?.method).toBe("DELETE");
    expect(calls[0]!.url).toContain(
      `kitchen_dishes?tenant_id=eq.${T}&id=eq.${ID}`,
    );
    rows = [];
    expect((await failure(deleteDish(env, ctx, ID, fetchImpl))).code).toBe(
      "dish_not_found",
    );
  });
});

describe("expenses", () => {
  it("lists one month: from the 1st to the 1st of the next (December → January)", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse([EXP_ROW]));
    expect(await listExpenses(env, ctx, "2026-12", fetchImpl)).toEqual({
      month: "2026-12",
      expenses: [
        {
          id: ID,
          kind: "luz",
          amountMinor: 5000,
          spentOn: "2026-12-02",
          note: null,
          updatedAt: UPDATED,
        },
      ],
    });
    expect(calls[0]!.url).toContain(`kitchen_expenses?tenant_id=eq.${T}&`);
    expect(calls[0]!.url).toContain(
      "spent_on=gte.2026-12-01&spent_on=lt.2027-01-01",
    );
  });

  it("summary adds each kind; kinds with nothing are 0", async () => {
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse([
        { kind: "luz", amount_minor: 5000 },
        { kind: "luz", amount_minor: 2500 },
        { kind: "nominas", amount_minor: 120000 },
      ]),
    );
    expect(await expenseSummary(env, ctx, "2026-02", fetchImpl)).toEqual({
      month: "2026-02",
      totals: { luz: 7500, agua: 0, gas: 0, nominas: 120000, otros: 0 },
      totalMinor: 127500,
    });
  });

  it("create and update send the fields; update with no row is 404", async () => {
    const input = {
      kind: "gas" as const,
      amountMinor: 3000,
      spentOn: "2026-12-05",
      note: "Bombona",
    };
    const { fetchImpl, calls } = fakeFetch((call) =>
      jsonResponse(call.init?.method === "POST" ? [EXP_ROW] : []),
    );
    await createExpense(env, ctx, input, fetchImpl);
    expect(sent(calls[0]!.init)).toEqual({
      tenant_id: T,
      kind: "gas",
      amount_minor: 3000,
      spent_on: "2026-12-05",
      note: "Bombona",
    });
    const err = await failure(updateExpense(env, ctx, ID, input, fetchImpl));
    expect([err.code, err.status]).toEqual(["expense_not_found", 404]);
    expect(calls[1]!.url).toContain(`tenant_id=eq.${T}&id=eq.${ID}`);
  });
});

describe("reservations", () => {
  const ROW = {
    id: ID,
    name: "Ana",
    phone: "600111222",
    day: "2026-12-14",
    time: "21:00",
    people: 4,
    status: "llego",
    note: null,
    source: "panel",
  };
  const input = {
    name: "Ana",
    phone: "600111222",
    day: "2026-12-14",
    time: "21:00",
    people: 4,
    note: null,
  };

  it("lists one day of this business ordered by time", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse([ROW]));
    const out = await listReservations(env, ctx, "2026-12-14", fetchImpl);
    expect(out).toEqual({
      day: "2026-12-14",
      reservations: [{ ...ROW }],
    });
    const url = calls[0]!.url;
    expect(url).toContain(`tenant_id=eq.${T}`);
    expect(url).toContain("day=eq.2026-12-14");
    expect(url).toContain("order=time.asc");
  });

  it("creates as panel through save_kitchen_reservation", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse({ status: "saved", id: ID }),
    );
    expect(await saveReservation(env, ctx, null, input, fetchImpl)).toEqual({
      id: ID,
    });
    expect(calls[0]!.url).toContain("/rpc/save_kitchen_reservation");
    expect(JSON.parse(String(calls[0]!.init?.body))).toMatchObject({
      p_tenant: T,
      p_id: null,
      p_people: 4,
      p_source: "panel",
    });
  });

  it("not_found is 404; a read-only business writes nothing", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse({ status: "not_found" }),
    );
    expect(
      (await failure(saveReservation(env, ctx, ID, input, fetchImpl))).status,
    ).toBe(404);
    expect(
      (await failure(setReservationStatus(env, ctx, ID, "llego", fetchImpl)))
        .status,
    ).toBe(404);
    calls.length = 0;
    expect(
      (await failure(setReservationStatus(env, RO, ID, "llego", fetchImpl)))
        .code,
    ).toBe("tenant_read_only");
    expect(calls).toHaveLength(0);
  });
});
