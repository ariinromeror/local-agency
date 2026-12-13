import { describe, expect, it } from "vitest";
import { bigNumbers, homeTarget } from "./hoy-view";
import type { Summary } from "./hoy-data";

const summary: Summary = {
  soldMinor: 3600,
  dishesSold: 3,
  ingredientsCostMinor: 1500,
  expensesMinor: 30000,
  boughtMinor: 1000,
  earnedMinor: -27900,
  reservations: 2,
};

describe("«Hoy»: cifras grandes", () => {
  it("Vendí, Gané y Reservas; si pierde dinero, Gané sale en rojo", () => {
    expect(bigNumbers(summary, "USD")).toEqual([
      { label: "Vendí", value: "USD 36.00" },
      { label: "Gané", value: "-USD 279.00", tone: "bad" },
      { label: "Reservas", value: "2" },
    ]);
  });

  it("si gana (o queda en cero) sale en verde", () => {
    const [, earned] = bigNumbers({ ...summary, earnedMinor: 1800 }, "USD");
    expect(earned).toEqual({ label: "Gané", value: "USD 18.00", tone: "good" });
    const [, zero] = bigNumbers({ ...summary, earnedMinor: 0 }, "USD");
    expect(zero!.tone).toBe("good");
  });
});

describe("portada del rubro", () => {
  it("un restaurante entra por «Hoy»; las demás tiendas no cambian", () => {
    expect(homeTarget("restaurante")).toBe("/hoy");
    expect(homeTarget("boutique")).toBeNull();
    expect(homeTarget(null)).toBeNull();
  });
});
