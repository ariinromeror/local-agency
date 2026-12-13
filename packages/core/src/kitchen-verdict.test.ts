import { describe, expect, it } from "vitest";
import {
  dishVerdict,
  pickDishesPerMonth,
  pickFixedCosts,
  shareOfFixedCosts,
} from "./kitchen-verdict.js";

describe("shareOfFixedCosts", () => {
  it("reparte los gastos entre los platos del mes, redondeando hacia arriba", () => {
    expect(shareOfFixedCosts(30000, 1000)).toBe(30);
    expect(shareOfFixedCosts(1000, 3)).toBe(334);
  });
  it("sin platos al mes no reparte nada", () => {
    expect(shareOfFixedCosts(30000, 0)).toBe(0);
    expect(shareOfFixedCosts(30000, null)).toBe(0);
  });
});

describe("dishVerdict", () => {
  it("verde: deja el 20 % o más", () => {
    expect(dishVerdict(1200, 500, 30)).toEqual({
      light: "verde",
      ingredientsMinor: 500,
      shareMinor: 30,
      leavesMinor: 670,
      suggestedMinor: null,
      missingPrice: null,
    });
  });
  it("falta un precio: amarillo, sin precio sugerido y dice cuál falta", () => {
    const v = dishVerdict(1000, 100, 0, "Huevos");
    expect(v.light).toBe("amarillo");
    expect(v.missingPrice).toBe("Huevos");
    expect(v.suggestedMinor).toBeNull();
  });
  it("amarillo: deja menos del 20 % y sugiere precio", () => {
    const v = dishVerdict(1000, 800, 100);
    expect(v.light).toBe("amarillo");
    expect(v.leavesMinor).toBe(100);
    expect(v.suggestedMinor).toBe(1300);
  });
  it("rojo: pierde dinero", () => {
    const v = dishVerdict(800, 600, 280);
    expect(v.light).toBe("rojo");
    expect(v.leavesMinor).toBe(-80);
    expect(v.suggestedMinor).toBe(1300);
  });
  it("borde: justo el 20 % es verde", () => {
    expect(dishVerdict(1000, 700, 100).light).toBe("verde");
  });
  it("dejar justo 0 es amarillo", () => {
    expect(dishVerdict(1000, 900, 100).light).toBe("amarillo");
  });
  it("precio 0", () => {
    expect(dishVerdict(0, 300, 0).light).toBe("rojo");
    const free = dishVerdict(0, 0, 0);
    expect(free.light).toBe("amarillo");
    expect(free.suggestedMinor).toBeNull();
  });
});

describe("pickFixedCosts", () => {
  it("usa el mes actual y, si va vacío, el anterior", () => {
    expect(pickFixedCosts(0, 50000)).toBe(50000);
    expect(pickFixedCosts(1200, 50000)).toBe(1200);
  });
});

describe("pickDishesPerMonth", () => {
  it("usa las ventas reales del mes anterior y, si no hay, la estimación", () => {
    expect(pickDishesPerMonth(0, 900)).toBe(900);
    expect(pickDishesPerMonth(1500, 900)).toBe(1500);
    expect(pickDishesPerMonth(0, null)).toBeNull();
  });
});
