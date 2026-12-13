import { describe, expect, it } from "vitest";
import {
  buildReservation,
  hasDishes,
  reservationUrl,
  RESERVATION_ERRORS,
} from "./reservation-form";

const TODAY = "2026-12-13";
const OK = {
  name: " Ana ",
  phone: "099 123 4567",
  day: "2026-12-20",
  time: "21:00",
  people: "4",
  note: " ",
};

describe("buildReservation", () => {
  it("arma el cuerpo limpio", () => {
    expect(buildReservation(OK, TODAY, null)).toEqual({
      ok: true,
      payload: {
        name: "Ana",
        phone: "0991234567",
        day: "2026-12-20",
        time: "21:00",
        people: 4,
        note: "",
      },
    });
  });

  it("hoy sí vale", () => {
    expect(buildReservation({ ...OK, day: TODAY }, TODAY, null).ok).toBe(true);
  });

  it("un día que ya pasó: «Elige hoy o un día que venga»", () => {
    expect(buildReservation({ ...OK, day: "2026-12-12" }, TODAY, null)).toEqual(
      {
        ok: false,
        field: "day",
        error: "Elige hoy o un día que venga",
      },
    );
  });

  it("sin día: pide el día", () => {
    const r = buildReservation({ ...OK, day: "" }, TODAY, null);
    expect(r).toMatchObject({ ok: false, field: "day" });
  });

  it.each([
    ["name", { name: " " }],
    ["phone", { phone: "12" }],
    ["time", { time: "" }],
    ["people", { people: "0" }],
    ["people", { people: "abc" }],
    ["people", { people: "51" }],
  ])("campo %s mal", (field, patch) => {
    const r = buildReservation({ ...OK, ...patch }, TODAY, null);
    expect(r).toMatchObject({ ok: false, field });
  });

  it("agrega el token de Turnstile si lo hay", () => {
    const r = buildReservation(OK, TODAY, "tok");
    expect(r.ok && r.payload["cf-turnstile-response"]).toBe("tok");
  });
});

describe("reservationUrl", () => {
  it("cambia el final de la dirección de pedidos", () => {
    expect(reservationUrl("https://w.example/orders/telegram-ops")).toBe(
      "https://w.example/reservations",
    );
  });
  it("sin dirección válida: null", () => {
    expect(reservationUrl("")).toBeNull();
    expect(reservationUrl("http://w.example/orders/telegram-ops")).toBeNull();
  });
});

describe("hasDishes", () => {
  it("solo un restaurante tiene platos en la carta", () => {
    expect(hasDishes([{ categoria: "Platos" }])).toBe(true);
    expect(hasDishes([{ categoria: "Ropa" }])).toBe(false);
    expect(hasDishes([])).toBe(false);
  });
});

describe("RESERVATION_ERRORS", () => {
  it("traduce lo que responde el servidor", () => {
    expect(RESERVATION_ERRORS["turnstile_failed"]).toMatch(/persona/);
    expect(RESERVATION_ERRORS["not_found"]).toBeTruthy();
  });
});
