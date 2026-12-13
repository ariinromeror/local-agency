import { describe, expect, it } from "vitest";
import { formatQuantity, purchaseBody, stockLine } from "./compras-view";

describe("stockLine", () => {
  it("dice cuánto hay", () => {
    expect(
      stockLine({ name: "Arroz", onHand: 2.5, unit: "kg", tracked: true }),
    ).toBe("Arroz · 2,5 kg");
  });
  it("sin compras anotadas: sin contar", () => {
    expect(
      stockLine({ name: "Arroz", onHand: 0, unit: "kg", tracked: false }),
    ).toBe("Arroz · sin contar");
  });
  it("ud se lee «ud» y no enseña ceros de más", () => {
    expect(
      stockLine({ name: "Huevos", onHand: 12, unit: "ud", tracked: true }),
    ).toBe("Huevos · 12 ud");
    expect(formatQuantity(0.125)).toBe("0,125");
    expect(formatQuantity(3)).toBe("3");
  });
});

describe("purchaseBody", () => {
  const ok = { ingredientId: "i1", unit: "kg" as const };
  it("pasa gramos a kilos y el precio a céntimos", () => {
    expect(
      purchaseBody({
        ...ok,
        quantityText: "500",
        written: "g",
        paidText: "3,50",
      }),
    ).toEqual({
      ok: true,
      body: { ingredientId: "i1", quantity: 0.5, totalMinor: 350 },
    });
  });
  it("pide lo que falta con palabras sencillas", () => {
    expect(
      purchaseBody({ ...ok, quantityText: "", written: "kg", paidText: "3" }),
    ).toEqual({
      ok: false,
      error: "Escribe cuánto compraste.",
    });
    expect(
      purchaseBody({ ...ok, quantityText: "0", written: "kg", paidText: "3" }),
    ).toEqual({
      ok: false,
      error: "Escribe cuánto compraste.",
    });
    expect(
      purchaseBody({ ...ok, quantityText: "2", written: "kg", paidText: "x" }),
    ).toEqual({
      ok: false,
      error: "Escribe cuánto pagaste.",
    });
    expect(
      purchaseBody({
        ingredientId: "",
        unit: "kg",
        quantityText: "2",
        written: "kg",
        paidText: "3",
      }),
    ).toEqual({ ok: false, error: "Elige qué compraste." });
  });
});
