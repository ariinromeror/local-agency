import { describe, expect, it } from "vitest";
import {
  currentMonth,
  dayInMonth,
  defaultDay,
  kindLabel,
  monthTitle,
  shiftMonth,
} from "./gastos-calc";

describe("cálculo de Gastos", () => {
  it("mes actual y día propuesto", () => {
    const now = new Date(2026, 11, 13);
    expect(currentMonth(now)).toBe("2026-12");
    expect(defaultDay("2026-12", now)).toBe("2026-12-13");
    expect(defaultDay("2026-11", now)).toBe("2026-11-01");
  });
  it("cambiar de mes cruza el año", () => {
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-05", 1)).toBe("2026-06");
  });
  it("nombre del mes y del tipo", () => {
    expect(monthTitle("2026-12")).toBe("diciembre 2026");
    expect(kindLabel("nominas")).toBe("Nóminas");
    expect(kindLabel("raro")).toBe("raro");
  });
  it("día válido dentro del mes", () => {
    expect(dayInMonth("2026-12-31", "2026-12")).toBe(true);
    expect(dayInMonth("2026-11-30", "2026-12")).toBe(false);
    expect(dayInMonth("2026-02-30", "2026-02")).toBe(false);
    expect(dayInMonth("hoy", "2026-12")).toBe(false);
  });
});
