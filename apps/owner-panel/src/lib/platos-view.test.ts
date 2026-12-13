import { describe, expect, it } from "vitest";
import { dishVerdict } from "@local-saas-engine/core/kitchen-verdict";
import { ingredientText, verdictLine } from "./platos-view";

const tomato = {
  id: "a",
  name: "Tomate",
  unit: "kg",
  priceMinor: 400,
} as const;

describe("textos de Platos", () => {
  it("ingrediente", () => {
    expect(ingredientText(tomato, "USD")).toBe("Tomate · USD 4.00 por kg");
  });
});

describe("verdictLine", () => {
  it("verde", () => {
    expect(verdictLine(dishVerdict(1200, 500, 30), "USD")).toEqual({
      icon: "🟢",
      text: "Te deja USD 6.70 por plato",
      hint: null,
    });
  });
  it("amarillo: ajustado, con precio sugerido", () => {
    expect(verdictLine(dishVerdict(1000, 800, 100), "USD")).toEqual({
      icon: "🟡",
      text: "Te deja USD 1.00 por plato",
      hint: "Ajustado: súbelo a USD 13.00",
    });
  });
  it("rojo: pierde dinero", () => {
    expect(verdictLine(dishVerdict(800, 600, 280), "USD")).toEqual({
      icon: "🔴",
      text: "Pierdes USD 0.80 por plato",
      hint: "Súbelo a USD 13.00",
    });
  });
  it("sin precio ni coste: pide ponerle precio", () => {
    expect(verdictLine(dishVerdict(0, 0, 0), "USD").hint).toBe("Ponle precio");
  });
});
