import { describe, expect, it } from "vitest";
import { dayLabel, dayTitle } from "./day-text";

describe("dayLabel", () => {
  it("escribe día de la semana, día y mes abreviados, en minúsculas", () => {
    expect(dayLabel("2026-11-10")).toBe("mar 10 nov");
    expect(dayLabel("2026-11-09")).toBe("lun 9 nov");
    expect(dayLabel("2026-01-01")).toBe("jue 1 ene");
  });
});

describe("dayTitle", () => {
  it("dice Hoy y Ayer; los demás días, su etiqueta", () => {
    expect(dayTitle("2026-11-10", "2026-11-10")).toBe("Hoy");
    expect(dayTitle("2026-11-09", "2026-11-10")).toBe("Ayer");
    expect(dayTitle("2026-11-08", "2026-11-10")).toBe("dom 8 nov");
  });
});
