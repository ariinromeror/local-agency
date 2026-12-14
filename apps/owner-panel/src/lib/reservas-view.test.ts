import { describe, expect, it } from "vitest";
import {
  dayChoice,
  dayStripLabel,
  dayTitle,
  daySummary,
  monthTitle,
  monthGrid,
  splitTurns,
  weekOf,
  reservationLine,
  shiftDay,
  statusChip,
  telHref,
} from "./reservas-view";

const base = {
  id: "1",
  name: "Ana",
  phone: "600111222",
  day: "2026-12-14",
  time: "21:00",
  people: 4,
  status: "confirmada",
  note: null,
  source: "panel",
} as const;

describe("textos de Reservas", () => {
  it("línea de la reserva: hora, nombre y personas", () => {
    expect(reservationLine(base)).toBe("21:00 · Ana · 4 personas");
    expect(reservationLine({ ...base, people: 1 })).toBe(
      "21:00 · Ana · 1 persona",
    );
  });

  it("los 4 estados tienen su chip", () => {
    expect(statusChip("pendiente")).toEqual({
      label: "Pendiente",
      tone: "warn",
    });
    expect(statusChip("confirmada")).toEqual({
      label: "Confirmada",
      tone: "info",
    });
    expect(statusChip("llego")).toEqual({ label: "Llegó", tone: "ok" });
    expect(statusChip("cancelada")).toEqual({
      label: "Cancelada",
      tone: "off",
    });
  });

  it("un estado desconocido no rompe la pantalla", () => {
    expect(statusChip("raro")).toEqual({ label: "raro", tone: "off" });
  });

  it("cambiar de día suma o resta uno, también entre meses y años", () => {
    expect(shiftDay("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDay("2027-03-01", -1)).toBe("2027-02-28");
    expect(shiftDay("2026-12-14", 1)).toBe("2026-12-15");
  });

  it("título del día: «Hoy, domingo 14» o «sábado 13»", () => {
    expect(dayTitle("2026-12-14", "2026-12-14")).toBe("Hoy, lunes 14");
    expect(dayTitle("2026-12-13", "2026-12-14")).toBe("domingo 13");
  });

  it("el teléfono se llama con tel:", () => {
    expect(telHref("+34 600111222")).toBe("tel:+34600111222");
  });
});

describe("semana, mes y turnos", () => {
  it("la semana va de lunes a domingo, también al cruzar año", () => {
    expect(weekOf("2026-12-31")).toEqual([
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      "2027-01-01",
      "2027-01-02",
      "2027-01-03",
    ]);
    expect(weekOf("2026-12-14")[0]).toBe("2026-12-14");
    expect(weekOf("2026-12-20")[0]).toBe("2026-12-14");
  });

  it("el mes empieza en lunes y rellena con null", () => {
    const g = monthGrid("2027-02");
    expect(g[0]).toEqual([
      "2027-02-01",
      "2027-02-02",
      "2027-02-03",
      "2027-02-04",
      "2027-02-05",
      "2027-02-06",
      "2027-02-07",
    ]);
    expect(g).toHaveLength(4);
    const dec = monthGrid("2026-12");
    expect(dec[0]).toEqual([
      null,
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
      "2026-12-06",
    ]);
    expect(dec[dec.length - 1]).toEqual([
      "2026-12-28",
      "2026-12-29",
      "2026-12-30",
      "2026-12-31",
      null,
      null,
      null,
    ]);
  });

  it("16:59 es comida y 17:00 es cena; la cancelada va al final y no suma", () => {
    const r = (
      id: string,
      time: string,
      people: number,
      status = "confirmada",
    ) => ({
      ...base,
      id,
      time,
      people,
      status,
    });
    const t = splitTurns([
      r("a", "14:00", 4, "cancelada"),
      r("b", "16:59", 2),
      r("c", "17:00", 6),
      r("d", "21:00", 3),
      r("e", "13:00", 5),
    ]);
    expect(t.comida.map((x) => x.id)).toEqual(["b", "e", "a"]);
    expect(t.cena.map((x) => x.id)).toEqual(["c", "d"]);
    expect(t.comidaPeople).toBe(7);
    expect(t.cenaPeople).toBe(9);
  });

  it("Hoy y Mañana salen del día del negocio, no del móvil", () => {
    expect(dayChoice("2026-12-31")).toEqual({
      hoy: "2026-12-31",
      manana: "2027-01-01",
    });
  });
});

describe("textos de la semana y el mes", () => {
  it("título del mes", () => {
    expect(monthTitle("2026-12-18")).toBe("diciembre 2026");
    expect(monthTitle("2027-01")).toBe("enero 2027");
  });

  it("resumen del día: «Sábado 18 · 5 reservas · 26 personas»", () => {
    const r = (people: number, status = "confirmada") => ({
      ...base,
      people,
      status,
    });
    expect(daySummary("2026-12-19", "2026-12-14", [r(20), r(6)])).toBe(
      "Sábado 19 · 2 reservas · 26 personas",
    );
    expect(
      daySummary("2026-12-14", "2026-12-14", [r(1), r(5, "cancelada")]),
    ).toBe("Hoy, lunes 14 · 1 reserva · 1 persona");
    expect(daySummary("2026-12-19", "2026-12-14", [])).toBe("Sábado 19");
  });

  it("casilla de la semana: letra, número y personas", () => {
    expect(dayStripLabel("2026-12-18", 26)).toEqual({
      weekday: "V",
      number: "18",
      people: "26",
    });
    expect(dayStripLabel("2026-12-20", 0)).toEqual({
      weekday: "D",
      number: "20",
      people: "—",
    });
  });
});
