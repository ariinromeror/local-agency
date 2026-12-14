import { describe, expect, it } from "vitest";
import {
  buyAtSuggestions,
  formatQuantity,
  ingredientRows,
} from "./ingredientes-view";

const ing = (o: Record<string, unknown>) => ({
  id: "x",
  name: "X",
  unit: "kg" as const,
  priceMinor: 100 as number | null,
  yieldPct: 100,
  buyAt: null as string | null,
  ...o,
});

describe("ingredientRows", () => {
  const rows = ingredientRows(
    [
      ing({
        id: "c",
        name: "Cebolla",
        priceMinor: 500,
        yieldPct: 70,
        buyAt: "Mercado",
      }),
      ing({ id: "h", name: "Huevos", unit: "ud", priceMinor: null }),
      ing({ id: "a", name: "Arroz", priceMinor: 120 }),
    ],
    [
      { ingredientId: "c", tracked: true, onHand: 0.5, minQuantity: 2 },
      { ingredientId: "a", tracked: false, onHand: 0, minQuantity: null },
    ],
    [
      { items: [{ ingredientId: "c" }, { ingredientId: "a" }] },
      { items: [{ ingredientId: "c" }] },
    ],
  );

  it("va en orden alfabético", () => {
    expect(rows.map((r) => r.name)).toEqual(["Arroz", "Cebolla", "Huevos"]);
  });
  it("cebolla: precio real 714 y 2 platos", () => {
    const c = rows.find((r) => r.id === "c")!;
    expect(c.realPriceMinor).toBe(714);
    expect(c.dishCount).toBe(2);
    expect(c.onHand).toBe(0.5);
    expect(c.minQuantity).toBe(2);
    expect(c.missingPrice).toBe(false);
  });
  it("huevos sin precio: falta precio y precio real vacío", () => {
    const h = rows.find((r) => r.id === "h")!;
    expect(h.missingPrice).toBe(true);
    expect(h.realPriceMinor).toBeNull();
  });
  it("sin compras ni conteo: onHand null", () => {
    expect(rows.find((r) => r.id === "a")!.onHand).toBeNull();
    expect(rows.find((r) => r.id === "h")!.onHand).toBeNull();
  });
  it("un plato que repite el ingrediente cuenta una vez", () => {
    const r = ingredientRows(
      [ing({ id: "a", name: "A" })],
      [],
      [{ items: [{ ingredientId: "a" }, { ingredientId: "a" }] }],
    );
    expect(r[0]!.dishCount).toBe(1);
  });
});

describe("buyAtSuggestions", () => {
  it("únicos y en orden alfabético, sin vacíos", () => {
    const rows = ingredientRows(
      [
        ing({ id: "1", name: "A", buyAt: "Mercado" }),
        ing({ id: "2", name: "B", buyAt: "Makro" }),
        ing({ id: "3", name: "C", buyAt: "Mercado" }),
        ing({ id: "4", name: "D", buyAt: null }),
      ],
      [],
      [],
    );
    expect(buyAtSuggestions(rows)).toEqual(["Makro", "Mercado"]);
  });
});

describe("formatQuantity", () => {
  it("coma decimal, hasta 3 decimales y sin ceros de más", () => {
    expect(formatQuantity(2.5)).toBe("2,5");
    expect(formatQuantity(0.125)).toBe("0,125");
    expect(formatQuantity(3)).toBe("3");
  });
});
