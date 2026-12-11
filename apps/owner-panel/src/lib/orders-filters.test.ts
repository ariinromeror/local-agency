import { describe, expect, it } from "vitest";
import {
  DEFAULT_FILTERS,
  emptyText,
  filtersForCode,
  groupByDay,
  isDefaultFilters,
  moreText,
  ordersQuery,
  resultText,
  type OrdersFilters,
} from "./orders-filters";
import type { OwnerOrder } from "./orders-types";

const ZONE = "America/Guayaquil";
const NOW = Date.parse("2026-11-11T04:30:00Z");

function order(createdAt: string, code = "PED-1"): OwnerOrder {
  return {
    code,
    status: "new",
    createdAt,
    confirmedAt: null,
    buyerName: "Ana",
    buyerPhone: "593999111222",
    fulfillment: "pickup",
    deliveryAddress: null,
    totalMinor: 500,
    lines: [],
  };
}

const f = (over: Partial<OrdersFilters>): OrdersFilters => ({
  ...DEFAULT_FILTERS,
  ...over,
});

describe("ordersQuery", () => {
  it("con los filtros de entrada pide solo estado y orden", () => {
    expect(ordersQuery(DEFAULT_FILTERS, NOW, ZONE)).toBe(
      "status=new&sort=newest",
    );
  });

  it("«Hoy» se calcula con la hora de cada llamada, en la zona del negocio", () => {
    const today = f({ day: "today" });
    const before = new URLSearchParams(
      ordersQuery(today, Date.parse("2026-11-11T04:30:00Z"), ZONE),
    );
    const after = new URLSearchParams(
      ordersQuery(today, Date.parse("2026-11-11T05:30:00Z"), ZONE),
    );
    expect(before.get("day")).toBe("2026-11-10");
    expect(after.get("day")).toBe("2026-11-11");
  });

  it("«Ayer» es el día anterior al de hoy del negocio", () => {
    const q = new URLSearchParams(
      ordersQuery(f({ day: "yesterday" }), NOW, ZONE),
    );
    expect(q.get("day")).toBe("2026-11-09");
  });

  it("«Elegir día» manda la fecha elegida; sin fecha válida no manda day", () => {
    const picked = new URLSearchParams(
      ordersQuery(f({ day: "pick", pickedDay: "2026-11-03" }), NOW, ZONE),
    );
    expect(picked.get("day")).toBe("2026-11-03");
    const none = new URLSearchParams(
      ordersQuery(f({ day: "pick", pickedDay: "" }), NOW, ZONE),
    );
    expect(none.has("day")).toBe(false);
  });

  it("el buscador va recortado; solo espacios no se manda", () => {
    const q = new URLSearchParams(
      ordersQuery(f({ q: "  Ana María " }), NOW, ZONE),
    );
    expect(q.get("q")).toBe("Ana María");
    const blank = new URLSearchParams(ordersQuery(f({ q: "   " }), NOW, ZONE));
    expect(blank.has("q")).toBe(false);
  });
});

describe("filtros por código y por defecto", () => {
  it("filtersForCode abre en «Todos» con el código en el buscador", () => {
    expect(filtersForCode("PED-ABCD1234")).toEqual({
      ...DEFAULT_FILTERS,
      status: "all",
      q: "PED-ABCD1234",
    });
  });

  it("isDefaultFilters distingue los de entrada", () => {
    expect(isDefaultFilters(DEFAULT_FILTERS)).toBe(true);
    expect(isDefaultFilters(f({ sort: "oldest" }))).toBe(false);
  });

  it("una fecha elegida y luego descartada («Todos los días») no cuenta como filtro", () => {
    expect(isDefaultFilters(f({ day: "all", pickedDay: "2026-11-03" }))).toBe(
      true,
    );
    expect(isDefaultFilters(f({ day: "pick", pickedDay: "2026-11-03" }))).toBe(
      false,
    );
  });
});

describe("groupByDay", () => {
  it("agrupa por el día del negocio, no por el del aparato, y respeta el orden", () => {
    const groups = groupByDay(
      [order("2026-11-11T06:00:00Z", "A"), order("2026-11-11T03:00:00Z", "B")],
      ZONE,
    );
    expect(groups.map((g) => g.day)).toEqual(["2026-11-11", "2026-11-10"]);
    expect(groups.map((g) => g.orders.map((o) => o.code))).toEqual([
      ["A"],
      ["B"],
    ]);
  });

  it("junta los pedidos seguidos del mismo día", () => {
    const groups = groupByDay(
      [order("2026-11-11T16:00:00Z", "A"), order("2026-11-11T14:00:00Z", "B")],
      ZONE,
    );
    expect(groups).toHaveLength(1);
    expect(groups[0]!.orders).toHaveLength(2);
  });
});

describe("textos", () => {
  it("resultText", () => {
    expect(resultText(1)).toBe("1 pedido");
    expect(resultText(12)).toBe("12 pedidos");
  });

  it("moreText dice «más recientes» o «más antiguos» según el orden", () => {
    expect(moreText("newest")).toBe(
      "Mostrando los 50 más recientes. Afina con el día o el buscador.",
    );
    expect(moreText("oldest")).toBe(
      "Mostrando los 50 más antiguos. Afina con el día o el buscador.",
    );
  });

  it("emptyText: con los filtros de entrada conserva el texto de siempre", () => {
    expect(emptyText(DEFAULT_FILTERS)).toBe(
      "No hay pedidos nuevos. Cuando llegue uno, aparece aquí.",
    );
    expect(emptyText(f({ q: "ana" }))).toBe("No hay pedidos con estos filtros");
  });
});
