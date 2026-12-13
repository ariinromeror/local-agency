import { describe, expect, it } from "vitest";
import {
  grossQuantity,
  lineCostMinor,
  realPriceMinor,
} from "./kitchen-yield.js";

describe("aprovecho", () => {
  it("precio real: el precio sube cuando se aprovecha menos", () => {
    expect(realPriceMinor(500, 70)).toBe(714);
    expect(realPriceMinor(500, 100)).toBe(500);
  });
  it("sin precio no hay precio real", () => {
    expect(realPriceMinor(null, 70)).toBeNull();
  });
  it("coste de la línea sin redondear; sin precio cuesta 0", () => {
    expect(lineCostMinor(0.2, 500, 70)).toBeCloseTo(142.857, 2);
    expect(lineCostMinor(2, null, 50)).toBe(0);
  });
  it("cantidad bruta con 3 decimales", () => {
    expect(grossQuantity(0.2, 70)).toBe(0.286);
    expect(grossQuantity(1, 100)).toBe(1);
  });
});
