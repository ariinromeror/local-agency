import { describe, expect, it } from "vitest";
import {
  NO_SALES_TEXT,
  salesCountText,
  salesDayText,
  todayText,
} from "./sales-view";

describe("sales-view", () => {
  it("salesCountText", () => {
    expect(salesCountText(1)).toBe("1 pedido confirmado");
    expect(salesCountText(32)).toBe("32 pedidos confirmados");
  });

  it("salesDayText", () => {
    expect(
      salesDayText({ day: "2026-11-09", count: 5, totalMinor: 4800 }, "USD"),
    ).toBe("lun 9 nov · 5 pedidos · USD 48.00");
    expect(
      salesDayText({ day: "2026-11-09", count: 1, totalMinor: 500 }, "USD"),
    ).toBe("lun 9 nov · 1 pedido · USD 5.00");
  });

  it("todayText", () => {
    expect(todayText(1, 500, "USD")).toBe("1 confirmado · USD 5.00");
    expect(todayText(3, 1900, "USD")).toBe("3 confirmados · USD 19.00");
  });

  it("NO_SALES_TEXT", () => {
    expect(NO_SALES_TEXT).toBe("No hay ventas confirmadas en estas fechas.");
  });
});
