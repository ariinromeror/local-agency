import { describe, expect, it } from "vitest";
import { cardRows, lastSeenText, moneyText } from "./restaurant-card-view";

const now = Date.parse("2026-12-13T12:00:00Z");

describe("lastSeenText", () => {
  it("nunca", () => expect(lastSeenText(null, now)).toBe("nunca"));
  it("hace 2 días", () =>
    expect(lastSeenText("2026-12-11T12:00:00Z", now)).toBe("hace 2 días"));
  it("hace 1 día", () =>
    expect(lastSeenText("2026-12-12T11:00:00Z", now)).toBe("hace 1 día"));
  it("hoy cuando fue hace menos de un día", () =>
    expect(lastSeenText("2026-12-13T02:00:00Z", now)).toBe("hoy"));
  it("hora en el futuro (reloj distinto) → hoy", () =>
    expect(lastSeenText("2026-12-13T12:05:00Z", now)).toBe("hoy"));
  it("fecha ilegible → nunca", () =>
    expect(lastSeenText("no-es-fecha", now)).toBe("nunca"));
});

describe("moneyText", () => {
  it("céntimos a importe con coma y moneda", () =>
    expect(moneyText(3600, "USD")).toBe("36,00 USD"));
  it("negativo con signo menos", () =>
    expect(moneyText(-27900, "USD")).toBe("−279,00 USD"));
  it("cero", () => expect(moneyText(0, "EUR")).toBe("0,00 EUR"));
});

describe("cardRows", () => {
  it("los 4 datos de la ficha, en orden y con las mismas cifras de la API", () => {
    expect(
      cardRows(
        {
          soldMinor: 3600,
          earnedMinor: -27900,
          reservations: 2,
          currency: "USD",
          lastSeenAt: "2026-12-11T12:00:00Z",
        },
        now,
      ),
    ).toEqual([
      { label: "Vendió este mes", value: "36,00 USD" },
      { label: "Ganó este mes", value: "−279,00 USD" },
      { label: "Reservas del mes", value: "2" },
      { label: "Entró por última vez", value: "hace 2 días" },
    ]);
  });
});
