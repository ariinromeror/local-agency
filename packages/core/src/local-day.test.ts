import { describe, expect, it } from "vitest";
import {
  addDays,
  dayDiff,
  dayInZone,
  isDay,
  localDayBounds,
  timeInZone,
} from "./local-day.js";

describe("isDay", () => {
  it("acepta fechas que existen", () => {
    expect(isDay("2026-11-10")).toBe(true);
    expect(isDay("2028-02-29")).toBe(true);
  });

  it("rechaza fechas que no existen o con otro formato", () => {
    for (const bad of [
      "2026-02-30",
      "2026-02-29",
      "2026-2-3",
      "",
      "2026-11-10T00:00",
    ]) {
      expect(isDay(bad), bad).toBe(false);
    }
  });
});

describe("isDay: años fuera de rango", () => {
  it("rechaza años que harían fallar las cuentas con días", () => {
    expect(isDay("9999-12-31")).toBe(false);
    expect(isDay("1969-12-31")).toBe(false);
    expect(isDay("2999-12-31")).toBe(true);
    expect(isDay("1970-01-01")).toBe(true);
  });
});

describe("localDayBounds", () => {
  it("devuelve la medianoche local en UTC (Guayaquil, UTC-5)", () => {
    expect(localDayBounds("2026-11-10", "America/Guayaquil")).toEqual({
      from: "2026-11-10T05:00:00.000Z",
      to: "2026-11-11T05:00:00.000Z",
    });
  });

  it("el día del cambio de hora de primavera dura 23 horas (Madrid)", () => {
    expect(localDayBounds("2026-03-29", "Europe/Madrid")).toEqual({
      from: "2026-03-28T23:00:00.000Z",
      to: "2026-03-29T22:00:00.000Z",
    });
  });

  it("el día del cambio de hora de otoño dura 25 horas (Madrid)", () => {
    expect(localDayBounds("2026-10-25", "Europe/Madrid")).toEqual({
      from: "2026-10-24T22:00:00.000Z",
      to: "2026-10-25T23:00:00.000Z",
    });
  });
});

describe("localDayBounds: el cambio de hora cae a medianoche", () => {
  it("Santiago de Chile, 2016-08-14: la medianoche no existe, el día empieza a la 01:00", () => {
    expect(localDayBounds("2016-08-14", "America/Santiago")).toEqual({
      from: "2016-08-14T04:00:00.000Z",
      to: "2016-08-15T03:00:00.000Z",
    });
  });

  it("el día anterior termina donde empieza ese", () => {
    expect(localDayBounds("2016-08-13", "America/Santiago").to).toBe(
      "2016-08-14T04:00:00.000Z",
    );
  });
});

describe("timeInZone", () => {
  it("da HH:MM en la zona del negocio, no en la del proceso", () => {
    expect(timeInZone("2026-11-10T02:00:00Z", "America/Guayaquil")).toBe(
      "21:00",
    );
    expect(
      timeInZone(Date.parse("2026-11-10T02:05:00Z"), "Europe/Madrid"),
    ).toBe("03:05");
  });
});

describe("dayInZone", () => {
  // Las pruebas corren con la zona de la máquina (CET): es lo que se quiere probar.
  it("da el día del negocio aunque el proceso esté en otra zona", () => {
    expect(dayInZone("2026-11-11T04:30:00Z", "America/Guayaquil")).toBe(
      "2026-11-10",
    );
    expect(
      dayInZone(Date.parse("2026-11-11T05:00:00Z"), "America/Guayaquil"),
    ).toBe("2026-11-11");
  });
});

describe("addDays y dayDiff", () => {
  it("suma días cruzando mes y año", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });

  it("cuenta días entre dos fechas", () => {
    expect(dayDiff("2026-01-01", "2027-01-01")).toBe(365);
    expect(dayDiff("2026-11-10", "2026-11-10")).toBe(0);
    expect(dayDiff("2026-11-11", "2026-11-10")).toBe(-1);
  });
});
