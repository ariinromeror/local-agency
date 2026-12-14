import { describe, expect, it } from "vitest";
import {
  dishCost,
  moneyInput,
  parseDecimal,
  parseMinor,
  quantityUnits,
  signedMoney,
  toBaseQuantity,
} from "./platos-calc";

describe("parseDecimal y parseMinor", () => {
  it("acepta coma y punto", () => {
    expect(parseDecimal("12,50")).toBe(12.5);
    expect(parseDecimal(" 3.2 ")).toBe(3.2);
    expect(parseMinor("12,50")).toBe(1250);
    expect(parseMinor("0.1")).toBe(10);
    expect(parseMinor("19.99")).toBe(1999);
  });
  it("vacío, texto o negativo no valen", () => {
    expect(parseDecimal("")).toBeNull();
    expect(parseDecimal("abc")).toBeNull();
    expect(parseDecimal("-2")).toBeNull();
    expect(parseMinor("")).toBeNull();
  });
});

describe("unidades", () => {
  it("convierte gramos y ml a kg y l", () => {
    expect(toBaseQuantity(250, "g")).toBe(0.25);
    expect(toBaseQuantity(500, "ml")).toBe(0.5);
    expect(toBaseQuantity(1.5, "kg")).toBe(1.5);
    expect(toBaseQuantity(3, "ud")).toBe(3);
    expect(toBaseQuantity(1, "g")).toBe(0.001);
  });
  it("ofrece g con kg y ml con l", () => {
    expect(quantityUnits("kg")).toEqual(["kg", "g"]);
    expect(quantityUnits("l")).toEqual(["l", "ml"]);
    expect(quantityUnits("ud")).toEqual(["ud"]);
  });
});

describe("dishCost", () => {
  const ings = [
    { id: "a", priceMinor: 400, yieldPct: 100 },
    { id: "b", priceMinor: 250, yieldPct: 100 },
    { id: "c", priceMinor: 500, yieldPct: 70 },
    { id: "d", priceMinor: null, yieldPct: 100 },
  ];
  it("suma cantidad × precio y redondea al céntimo", () => {
    expect(
      dishCost(
        [
          { ingredientId: "a", quantity: 0.25 },
          { ingredientId: "b", quantity: 2 },
        ],
        ings,
      ),
    ).toBe(600);
    expect(dishCost([{ ingredientId: "a", quantity: 0.333 }], ings)).toBe(133);
  });
  it("usa el aprovecho: 0,2 kg de cebolla al 70 % cuesta 143", () => {
    expect(dishCost([{ ingredientId: "c", quantity: 0.2 }], ings)).toBe(143);
  });
  it("sin precio, esa línea cuenta 0", () => {
    expect(
      dishCost(
        [
          { ingredientId: "d", quantity: 3 },
          { ingredientId: "b", quantity: 1 },
        ],
        ings,
      ),
    ).toBe(250);
  });
  it("sin líneas cuesta 0 y un ingrediente borrado se ignora", () => {
    expect(dishCost([], ings)).toBe(0);
    expect(dishCost([{ ingredientId: "zz", quantity: 5 }], ings)).toBe(0);
  });
});

describe("texto de dinero", () => {
  it("ganancia negativa lleva signo menos", () => {
    expect(signedMoney(-250, "USD")).toBe("-USD 2.50");
    expect(signedMoney(300, "USD")).toBe("USD 3.00");
  });
  it("moneyInput devuelve el número para editar", () => {
    expect(moneyInput(1250)).toBe("12.50");
  });
});
