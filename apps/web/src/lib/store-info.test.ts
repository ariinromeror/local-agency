import { describe, expect, it } from "vitest";
import {
  hasAddress,
  splitAddress,
  storeStatus,
  visibleHours,
  whatsappHref,
} from "./store-info.js";

describe("whatsappHref", () => {
  it("arma el enlace con los dígitos", () => {
    expect(whatsappHref("34600000000")).toBe("https://wa.me/34600000000");
  });

  it("limpia espacios y el signo +", () => {
    expect(whatsappHref("+34 600 000 000")).toBe("https://wa.me/34600000000");
  });

  it.each([[""], [undefined], ["abc"], ["123"], ["1234567890123456"]])(
    "devuelve null si el número no sirve (%s)",
    (raw) => {
      expect(whatsappHref(raw)).toBeNull();
    },
  );
});

describe("visibleHours", () => {
  it("oculta el relleno «Horario: Consultar»", () => {
    expect(visibleHours([{ day: "Horario", hours: "Consultar" }])).toEqual([]);
  });

  it("sin filas no hay horario", () => {
    expect(visibleHours([])).toEqual([]);
  });

  it("deja pasar las filas reales", () => {
    const rows = [
      { day: "Lunes a viernes", hours: "07:00 – 19:00" },
      { day: "Sábado", hours: "08:00 – 15:00" },
    ];
    expect(visibleHours(rows)).toEqual(rows);
  });
});

describe("storeStatus", () => {
  it("cerrado hoy", () => {
    expect(storeStatus(true)).toEqual({ open: false, label: "Cerrado hoy" });
  });

  it.each([[false], [undefined]])("abierto hoy (%s)", (closed) => {
    expect(storeStatus(closed)).toEqual({ open: true, label: "Abierto hoy" });
  });
});

describe("hasAddress", () => {
  it("vacío o solo espacios no cuenta", () => {
    expect(hasAddress("")).toBe(false);
    expect(hasAddress("  ")).toBe(false);
  });

  it("una dirección real cuenta", () => {
    expect(hasAddress("Av. Eloy Alfaro, Quito")).toBe(true);
  });
});

describe("splitAddress", () => {
  it("separa la calle del resto en la primera coma", () => {
    expect(splitAddress("Calle Mayor 35, Valle Nuevo")).toEqual({
      street: "Calle Mayor 35",
      rest: "Valle Nuevo",
    });
  });

  it("deja en el resto todo lo que sigue a la primera coma", () => {
    expect(splitAddress("Av. Eloy Alfaro N32-145, Quito, Ecuador")).toEqual({
      street: "Av. Eloy Alfaro N32-145",
      rest: "Quito, Ecuador",
    });
  });

  it("sin coma, todo es la calle", () => {
    expect(splitAddress("  Plaza Mayor 1  ")).toEqual({
      street: "Plaza Mayor 1",
      rest: "",
    });
  });
});
