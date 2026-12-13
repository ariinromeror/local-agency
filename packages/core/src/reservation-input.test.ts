import { describe, expect, it } from "vitest";
import { parseReservationFields } from "./reservation-input.js";

const OK = {
  name: " Ana ",
  phone: "+593 99 123 4567",
  day: "2026-12-20",
  time: "21:30",
  people: 4,
  note: "  ventana  ",
};

describe("parseReservationFields", () => {
  it("limpia nombre, teléfono y nota", () => {
    expect(parseReservationFields(OK)).toEqual({
      ok: true,
      value: {
        name: "Ana",
        phone: "+593991234567",
        day: "2026-12-20",
        time: "21:30",
        people: 4,
        note: "ventana",
      },
    });
  });

  it("la nota es opcional", () => {
    const { note: _n, ...rest } = OK;
    expect(parseReservationFields(rest)).toMatchObject({
      ok: true,
      value: { note: null },
    });
  });

  it.each([
    ["name", { name: "" }],
    ["phone", { phone: "abc" }],
    ["day", { day: "2026-02-31" }],
    ["time", { time: "25:00" }],
    ["people", { people: 0 }],
    ["people", { people: 51 }],
    ["people", { people: 2.5 }],
    ["note", { note: "x".repeat(201) }],
  ])("campo %s inválido", (field, patch) => {
    expect(parseReservationFields({ ...OK, ...patch })).toEqual({
      ok: false,
      field,
    });
  });

  it("algo que no es un objeto se rechaza", () => {
    expect(parseReservationFields([1])).toEqual({ ok: false, field: "body" });
    expect(parseReservationFields(null)).toEqual({ ok: false, field: "body" });
  });
});
