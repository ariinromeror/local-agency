import { afterEach, describe, expect, it, vi } from "vitest";
import type { OwnerContext } from "./auth.js";
import type { OwnerApiEnv } from "./env.js";
import { fakeFetch, jsonResponse } from "./fake-fetch.js";
import { ApiError } from "./http.js";
import {
  cleanSearch,
  confirmOrder,
  listOrders,
  parseOrderFilters,
  type OrderFilters,
} from "./orders.js";

const env: OwnerApiEnv = {
  SUPABASE_URL: "https://proj.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "k".repeat(32),
  OWNER_PANEL_ORIGINS: "https://panel.example",
};
const ctx: OwnerContext = {
  userId: "u1",
  email: "a@b.co",
  tenantId: "11111111-1111-4111-8111-111111111111",
  tenantName: "Panadería Sol",
  tenantSlug: "panaderia-sol",
  currency: "USD",
  timezone: "America/Guayaquil",
  readOnly: false,
};

afterEach(() => vi.restoreAllMocks());

const ROW = {
  order_code: "PED-ABCD1234",
  status: "recibido",
  created_at: "2026-11-10T10:00:00Z",
  confirmed_at: null,
  buyer_name: "Ana",
  customer_wa_id: "593999111222",
  fulfillment_method: "delivery",
  delivery_address: "Calle 1",
  subtotal_minor: 1500,
  order_items: [
    {
      sku: "PAN-1",
      name: null,
      qty: 2,
      options: {},
      unit_price_minor: 500,
    },
    {
      sku: "TOR-1",
      name: "Torta",
      qty: 1,
      options: { sabor: "vainilla" },
      unit_price_minor: 500,
    },
  ],
};

const BASE: OrderFilters = {
  status: "new",
  day: null,
  q: null,
  sort: "newest",
};

/** The orders list for `filters` over a fake Supabase that answers `rows`; returns the call URL too. */
async function list(filters: Partial<OrderFilters>, rows: unknown[] = []) {
  const { fetchImpl, calls } = fakeFetch(() => jsonResponse(rows));
  const page = await listOrders(env, ctx, { ...BASE, ...filters }, fetchImpl);
  return { page, calls, url: calls[0] ? new URL(calls[0].url) : null };
}

async function failure(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ApiError);
    return e as ApiError;
  }
  throw new Error("expected a rejection");
}

describe("listOrders", () => {
  it("filters by the context's tenant, newest first, max 50, with the lines embedded", async () => {
    const { calls, url: u } = await list({});
    expect(calls).toHaveLength(1);
    const url = u!;
    expect(url.origin + url.pathname).toBe(
      "https://proj.supabase.co/rest/v1/orders",
    );
    expect(url.searchParams.get("tenant_id")).toBe(`eq.${ctx.tenantId}`);
    expect(url.searchParams.get("status")).toBe("eq.recibido");
    expect(url.searchParams.get("order")).toBe("created_at.desc");
    expect(url.searchParams.get("limit")).toBe("51");
    expect(url.searchParams.get("select")).toContain(
      "order_items(sku,name,qty,options,unit_price_minor)",
    );
    expect(url.searchParams.getAll("tenant_id")).toHaveLength(1);
  });

  it("confirmed means every status except recibido", async () => {
    const { url } = await list({ status: "confirmed" });
    expect(url!.searchParams.get("status")).toBe("neq.recibido");
  });

  it("maps rows: recibido → new, a line without name shows its SKU, options stay a map", async () => {
    const {
      page: {
        orders: [o],
      },
    } = await list({}, [ROW]);
    expect(o).toEqual({
      code: "PED-ABCD1234",
      status: "new",
      createdAt: "2026-11-10T10:00:00Z",
      confirmedAt: null,
      buyerName: "Ana",
      buyerPhone: "593999111222",
      fulfillment: "delivery",
      deliveryAddress: "Calle 1",
      totalMinor: 1500,
      lines: [
        {
          sku: "PAN-1",
          name: "PAN-1",
          qty: 2,
          options: {},
          unitPriceMinor: 500,
        },
        {
          sku: "TOR-1",
          name: "Torta",
          qty: 1,
          options: { sabor: "vainilla" },
          unitPriceMinor: 500,
        },
      ],
    });
  });

  it("any status other than recibido maps to confirmed", async () => {
    const rows = ["confirmado", "pagado", "entregado"].map((status) => ({
      ...ROW,
      status,
      confirmed_at: "2026-11-10T11:00:00Z",
    }));
    const {
      page: { orders: out },
    } = await list({ status: "confirmed" }, rows);
    expect(out.map((o) => o.status)).toEqual([
      "confirmed",
      "confirmed",
      "confirmed",
    ]);
    expect(out[0]!.confirmedAt).toBe("2026-11-10T11:00:00Z");
  });

  it("503 service_unavailable when Supabase answers an error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { fetchImpl } = fakeFetch(() => jsonResponse({ message: "x" }, 500));
    const err = await failure(listOrders(env, ctx, BASE, fetchImpl));
    expect([err.status, err.code]).toEqual([503, "service_unavailable"]);
  });

  it("status all sends no status filter", async () => {
    const { url } = await list({ status: "all" });
    expect(url!.searchParams.has("status")).toBe(false);
  });

  it("day filters created_at between the local midnights of the business zone", async () => {
    const { url } = await list({ day: "2026-11-10" });
    expect(url!.searchParams.getAll("created_at")).toEqual([
      "gte.2026-11-10T05:00:00.000Z",
      "lt.2026-11-11T05:00:00.000Z",
    ]);
  });

  it("without a day it does not need the timezone", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse([]));
    await listOrders(env, { ...ctx, timezone: null }, BASE, fetchImpl);
    expect(calls).toHaveLength(1);
  });

  it("day with no timezone → 503 service_unavailable and no Supabase call", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse([]));
    const err = await failure(
      listOrders(
        env,
        { ...ctx, timezone: null },
        { ...BASE, day: "2026-11-10" },
        fetchImpl,
      ),
    );
    expect([err.status, err.code]).toEqual([503, "service_unavailable"]);
    expect(calls).toHaveLength(0);
  });

  it("q searches name and code with one or=, one tenant_id", async () => {
    const { url } = await list({ q: "ana" });
    expect(url!.searchParams.get("or")).toBe(
      '(buyer_name.ilike."*ana*",order_code.ilike."*ana*")',
    );
    expect(url!.searchParams.getAll("or")).toHaveLength(1);
    expect(url!.searchParams.getAll("tenant_id")).toHaveLength(1);
  });

  it("sort oldest asks created_at ascending", async () => {
    const { url } = await list({ sort: "oldest" });
    expect(url!.searchParams.get("order")).toBe("created_at.asc");
  });

  it("51 rows → the first 50 and more: true; 50 rows → more: false", async () => {
    const rows = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        ...ROW,
        order_code: `PED-${String(i).padStart(8, "0")}`,
      }));
    const many = await list({}, rows(51));
    expect(many.page.orders).toHaveLength(50);
    expect(many.page.more).toBe(true);
    expect(many.page.orders[49]!.code).toBe("PED-00000049");
    const exact = await list({}, rows(50));
    expect(exact.page.orders).toHaveLength(50);
    expect(exact.page.more).toBe(false);
  });

  it("a failing Supabase never writes the search text to the log", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { fetchImpl } = fakeFetch(() => jsonResponse({ message: "x" }, 500));
    const err = await failure(
      listOrders(env, ctx, { ...BASE, q: "Ana Secreta" }, fetchImpl),
    );
    expect([err.status, err.code]).toEqual([503, "service_unavailable"]);
    expect(JSON.stringify(spy.mock.calls)).not.toContain("Secreta");
  });
});

describe("query string → listOrders: a search cannot change the shape of the query", () => {
  it("q=a),tenant_id.neq.x,(b keeps one tenant_id and one inert or value", async () => {
    const filters = parseOrderFilters(
      new URLSearchParams({ status: "all", q: "a),tenant_id.neq.x,(b" }),
    );
    const { url } = await list(filters);
    expect(url!.searchParams.getAll("tenant_id")).toEqual([
      `eq.${ctx.tenantId}`,
    ]);
    expect(url!.searchParams.getAll("or")).toEqual([
      '(buyer_name.ilike."*atenantid.neq.xb*",order_code.ilike."*atenantid.neq.xb*")',
    ]);
  });

  it("q with quotes and backslashes cannot close the quoted value", async () => {
    const filters = parseOrderFilters(
      new URLSearchParams({ status: "all", q: 'x\\"),status.eq.recibido,("' }),
    );
    const { url } = await list(filters);
    expect(url!.searchParams.get("or")).toBe(
      '(buyer_name.ilike."*xstatus.eq.recibido*",order_code.ilike."*xstatus.eq.recibido*")',
    );
  });
});

describe("cleanSearch", () => {
  it("removes the characters that would change the or= filter", () => {
    expect(cleanSearch("a),status.eq.recibido,(x")).toBe(
      "astatus.eq.recibidox",
    );
    expect(cleanSearch('50%_*\\"')).toBe("50");
  });

  it("keeps accents, trims, drops control characters", () => {
    expect(cleanSearch("  José  ")).toBe("José");
    expect(cleanSearch("\u0000ana")).toBe("ana");
  });

  it("empty after cleaning → null", () => {
    expect(cleanSearch("%%%")).toBeNull();
    expect(cleanSearch(null)).toBeNull();
    expect(cleanSearch("   ")).toBeNull();
  });

  it("keeps at most 40 characters (whole emoji, no broken pairs)", () => {
    expect(cleanSearch("a".repeat(60))).toBe("a".repeat(40));
    const out = cleanSearch("😀".repeat(50))!;
    expect(Array.from(out)).toHaveLength(40);
  });
});

describe("parseOrderFilters", () => {
  const parse = (qs: string) => parseOrderFilters(new URLSearchParams(qs));

  it("reads status, day, q and sort", () => {
    expect(parse("status=all&day=2026-11-10&q=ana&sort=oldest")).toEqual({
      status: "all",
      day: "2026-11-10",
      q: "ana",
      sort: "oldest",
    });
  });

  it("sort defaults to newest; day and q to null", () => {
    expect(parse("status=new")).toEqual(BASE);
  });

  it("a missing or unknown status → 400 invalid_status", () => {
    for (const qs of ["", "status=todo"]) {
      expect(() => parse(qs), qs).toThrow(ApiError);
    }
    try {
      parse("status=todo");
    } catch (e) {
      expect((e as ApiError).code).toBe("invalid_status");
    }
  });

  it("a day that does not exist → 400 invalid_day", () => {
    try {
      parse("status=all&day=2026-02-30");
      throw new Error("expected a throw");
    } catch (e) {
      expect([(e as ApiError).status, (e as ApiError).code]).toEqual([
        400,
        "invalid_day",
      ]);
    }
  });

  it("an unknown sort → 400 invalid_sort", () => {
    try {
      parse("status=new&sort=random");
      throw new Error("expected a throw");
    } catch (e) {
      expect([(e as ApiError).status, (e as ApiError).code]).toEqual([
        400,
        "invalid_sort",
      ]);
    }
  });
});

describe("confirmOrder", () => {
  it("calls the RPC with the context's tenant, the code and force", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse({ status: "confirmed", short: [] }),
    );
    const out = await confirmOrder(env, ctx, "PED-ABCD1234", true, fetchImpl);
    expect(out).toEqual({ status: "confirmed", short: [] });
    expect(calls[0]!.url).toBe(
      "https://proj.supabase.co/rest/v1/rpc/confirm_order",
    );
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
      p_tenant: ctx.tenantId,
      p_order_code: "PED-ABCD1234",
      p_force: true,
    });
  });

  it("keeps the option of a short line and never invents one", async () => {
    const short = [
      { sku: "ROPA-1", name: "Camiseta", qty: 2, stock: 1, option: "M" },
      { sku: "PAN-1", name: "Pan", qty: 3, stock: 1 },
    ];
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse({ status: "short", short }),
    );
    const out = await confirmOrder(env, ctx, "PED-1", false, fetchImpl);
    expect(out.short).toEqual(short);
    expect("option" in out.short[1]!).toBe(false);
  });

  it("returns the short list as it comes", async () => {
    const short = [{ sku: "PAN-1", name: "Pan", qty: 3, stock: 1 }];
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse({ status: "short", short }),
    );
    expect(
      await confirmOrder(env, ctx, "PED-ABCD1234", false, fetchImpl),
    ).toEqual({ status: "short", short });
  });

  it("already_confirmed passes through", async () => {
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse({ status: "already_confirmed", short: [] }),
    );
    expect(
      (await confirmOrder(env, ctx, "PED-ABCD1234", false, fetchImpl)).status,
    ).toBe("already_confirmed");
  });

  it("not_found → 404 order_not_found", async () => {
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse({ status: "not_found", short: [] }),
    );
    const err = await failure(
      confirmOrder(env, ctx, "PED-ZZZZZZZZ", false, fetchImpl),
    );
    expect([err.status, err.code]).toEqual([404, "order_not_found"]);
  });

  it("'tenant not enabled' → 403 tenant_read_only", async () => {
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse(
        { code: "P0001", message: "confirm_order: tenant not enabled" },
        400,
      ),
    );
    const err = await failure(
      confirmOrder(env, ctx, "PED-ABCD1234", false, fetchImpl),
    );
    expect([err.status, err.code]).toEqual([403, "tenant_read_only"]);
  });

  it("deadlock (40P01) → 503 service_unavailable", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse({ code: "40P01", message: "deadlock detected" }, 409),
    );
    const err = await failure(
      confirmOrder(env, ctx, "PED-ABCD1234", false, fetchImpl),
    );
    expect([err.status, err.code]).toEqual([503, "service_unavailable"]);
  });

  it("any other RPC failure → 503 and the log has no body", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse({ message: "secret detail" }, 500),
    );
    const err = await failure(
      confirmOrder(env, ctx, "PED-ABCD1234", false, fetchImpl),
    );
    expect([err.status, err.code]).toEqual([503, "service_unavailable"]);
    expect(JSON.stringify(log.mock.calls)).not.toContain("secret detail");
  });

  it("a malformed RPC answer is an unexpected failure (not an ApiError)", async () => {
    const { fetchImpl } = fakeFetch(() => jsonResponse({ status: "weird" }));
    await expect(
      confirmOrder(env, ctx, "PED-ABCD1234", false, fetchImpl),
    ).rejects.not.toBeInstanceOf(ApiError);
  });

  it("read-only context → 403 tenant_read_only without calling Supabase", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse({}));
    const err = await failure(
      confirmOrder(
        env,
        { ...ctx, readOnly: true },
        "PED-ABCD1234",
        false,
        fetchImpl,
      ),
    );
    expect([err.status, err.code]).toEqual([403, "tenant_read_only"]);
    expect(calls).toHaveLength(0);
  });
});
