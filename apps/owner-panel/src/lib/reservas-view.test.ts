import { describe, expect, it } from "vitest";
import {
  dayTitle,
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
