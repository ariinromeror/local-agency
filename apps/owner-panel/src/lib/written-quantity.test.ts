import { describe, expect, it } from "vitest";
import { parseWritten } from "./written-quantity";

describe("parseWritten", () => {
  it("nombre, cantidad y unidad al final", () => {
    expect(parseWritten("cebolla 200 g")).toEqual({
      name: "cebolla",
      quantity: 200,
      unit: "g",
    });
  });
  it("sin nombre: «200g»", () => {
    expect(parseWritten("200g")).toEqual({
      name: "",
      quantity: 200,
      unit: "g",
    });
  });
  it("nombre con varias palabras", () => {
    expect(parseWritten("Tomate cherry 250 g")).toEqual({
      name: "Tomate cherry",
      quantity: 250,
      unit: "g",
    });
    expect(parseWritten("tomate 2 kg")).toEqual({
      name: "tomate",
      quantity: 2,
      unit: "kg",
    });
  });
  it("coma o punto decimal", () => {
    expect(parseWritten("arroz 0,5 kg")?.quantity).toBe(0.5);
    expect(parseWritten("arroz 1.5 kg")?.quantity).toBe(1.5);
  });
  it("cantidad sin unidad", () => {
    expect(parseWritten("huevos 2")).toEqual({
      name: "huevos",
      quantity: 2,
      unit: null,
    });
    expect(parseWritten("2")).toEqual({ name: "", quantity: 2, unit: null });
  });
  it("sin cantidad", () => {
    expect(parseWritten("leche")).toEqual({
      name: "leche",
      quantity: null,
      unit: null,
    });
  });
  it("vacío → null", () => {
    expect(parseWritten("   ")).toBeNull();
  });
});
