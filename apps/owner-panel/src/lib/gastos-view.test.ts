import { describe, expect, it } from "vitest";
import { expenseText, shareText, summaryRows } from "./gastos-view";

describe("textos de Gastos", () => {
  it("gasto con y sin nota", () => {
    const e = {
      id: "1",
      kind: "luz",
      amountMinor: 5000,
      spentOn: "2026-12-05",
      note: null,
    } as const;
    expect(expenseText(e, "USD")).toBe("2026-12-05 · Luz · USD 50.00");
    expect(expenseText({ ...e, note: "factura" }, "USD")).toBe(
      "2026-12-05 · Luz · USD 50.00 · factura",
    );
  });
  it("resumen: un tipo por fila y el total", () => {
    const rows = summaryRows(
      {
        month: "2026-12",
        totals: { luz: 5000, agua: 0, gas: 0, nominas: 100000, otros: 0 },
        totalMinor: 105000,
      },
      "USD",
    );
    expect(rows).toHaveLength(6);
    expect(rows[0]).toEqual({ label: "Luz", value: "USD 50.00" });
    expect(rows[5]).toEqual({ label: "Total del mes", value: "USD 1050.00" });
  });
});

describe("shareText", () => {
  it("dice cuánto reparte cada plato", () => {
    expect(shareText(30000, 1000, "USD")).toBe(
      "Esto reparte USD 0.30 en cada plato",
    );
  });
  it("sin platos al mes no hay frase", () => {
    expect(shareText(30000, null, "USD")).toBeNull();
  });
});
