import { describe, expect, it } from "vitest";
import { customRangeError, presetRange } from "./sales-range";
import { apiErrorText } from "./api";

const GYE = "America/Guayaquil";

describe("presetRange", () => {
  it("semana: del lunes a hoy (hoy domingo y hoy lunes)", () => {
    const sunday = Date.parse("2026-11-15T17:00:00Z");
    expect(presetRange("week", sunday, GYE)).toEqual({
      from: "2026-11-09",
      to: "2026-11-15",
    });
    const monday = Date.parse("2026-11-09T17:00:00Z");
    expect(presetRange("week", monday, GYE)).toEqual({
      from: "2026-11-09",
      to: "2026-11-09",
    });
  });

  it("mes: del día 1 a hoy", () => {
    expect(
      presetRange("month", Date.parse("2026-11-01T17:00:00Z"), GYE),
    ).toEqual({ from: "2026-11-01", to: "2026-11-01" });
    expect(
      presetRange("month", Date.parse("2026-11-15T17:00:00Z"), GYE),
    ).toEqual({ from: "2026-11-01", to: "2026-11-15" });
  });

  it("año nuevo: la semana cruza de año y el mes empieza el 1", () => {
    const now = Date.parse("2027-01-01T17:00:00Z");
    expect(presetRange("week", now, GYE)).toEqual({
      from: "2026-12-28",
      to: "2027-01-01",
    });
    expect(presetRange("month", now, GYE)).toEqual({
      from: "2027-01-01",
      to: "2027-01-01",
    });
  });

  it("«Hoy» sigue el día del negocio al pasar su medianoche", () => {
    expect(
      presetRange("today", Date.parse("2026-11-11T04:30:00Z"), GYE),
    ).toEqual({ from: "2026-11-10", to: "2026-11-10" });
    expect(
      presetRange("today", Date.parse("2026-11-11T05:30:00Z"), GYE),
    ).toEqual({ from: "2026-11-11", to: "2026-11-11" });
  });
});

describe("customRangeError", () => {
  it("falta una fecha", () => {
    expect(customRangeError("", "2026-11-10")).toBe("Elige las dos fechas.");
    expect(customRangeError("2026-11-10", "")).toBe("Elige las dos fechas.");
  });

  it("al revés o de más de un año", () => {
    const text = apiErrorText("invalid_range");
    expect(customRangeError("2026-11-10", "2026-11-09")).toBe(text);
    expect(customRangeError("2026-01-01", "2027-01-02")).toBe(text);
  });

  it("rangos válidos", () => {
    expect(customRangeError("2026-01-01", "2027-01-01")).toBeNull();
    expect(customRangeError("2026-11-10", "2026-11-10")).toBeNull();
  });
});
