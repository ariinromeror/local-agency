import { describe, expect, it } from "vitest";
import { saleToast } from "./vender-view";

describe("saleToast", () => {
  it("dice qué se vendió", () => {
    expect(saleToast({ dishName: "Paella", shortage: [] })).toBe(
      "Vendido: Paella",
    );
  });
  it("avisa de lo que faltó", () => {
    expect(
      saleToast({
        dishName: "Paella",
        shortage: [{ ingredient: "Arroz", missing: 1.5 }],
      }),
    ).toBe("Vendido. Ojo: falta Arroz");
  });
  it("junta varios faltantes", () => {
    expect(
      saleToast({
        dishName: "Paella",
        shortage: [
          { ingredient: "Arroz", missing: 1 },
          { ingredient: "Sal", missing: 1 },
          { ingredient: "Azafrán", missing: 1 },
        ],
      }),
    ).toBe("Vendido. Ojo: falta Arroz, Sal y Azafrán");
  });
});
