import { describe, expect, it } from "vitest";
import type { Summary } from "./hoy-data";
import { boughtText, monthNumbers } from "./resumen-view";

const summary: Summary = {
  soldMinor: 3600,
  dishesSold: 3,
  ingredientsCostMinor: 1500,
  expensesMinor: 30000,
  boughtMinor: 1000,
  earnedMinor: -27900,
  reservations: 2,
};

describe("«Resumen del mes»", () => {
  it("Vendí, Gasté y Gané; Gané va en rojo si es negativo", () => {
    expect(monthNumbers(summary, "USD")).toEqual([
      { label: "Vendí", value: "USD 36.00" },
      { label: "Gasté", value: "USD 315.00" },
      { label: "Gané", value: "-USD 279.00", tone: "bad" },
    ]);
  });

  it("«Compré» va aparte y pequeño", () => {
    expect(boughtText(summary, "USD")).toBe("Compré: USD 10.00");
  });

  it("«Gasté» junta los gastos fijos y lo que costaron los ingredientes de lo vendido", () => {
    // Vendí − Gasté = Gané: Gasté = gastos + ingredientes de lo vendido (D8). 5000 − (0 + 1000) = 4000.
    const [sold, spent, earned] = monthNumbers(
      {
        ...summary,
        expensesMinor: 0,
        ingredientsCostMinor: 1000,
        soldMinor: 5000,
        earnedMinor: 4000,
      },
      "USD",
    );
    expect(sold!.value).toBe("USD 50.00");
    expect(spent!.value).toBe("USD 10.00");
    expect(earned).toEqual({ label: "Gané", value: "USD 40.00", tone: "good" });
  });
});
