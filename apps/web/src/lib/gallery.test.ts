import { describe, expect, it } from "vitest";
import { dotIndex, photosForColor } from "./gallery.js";

describe("dotIndex", () => {
  it("redondea a la foto que más se ve", () => {
    expect(dotIndex(0, 300, 3)).toBe(0);
    expect(dotIndex(310, 300, 3)).toBe(1);
    expect(dotIndex(440, 300, 3)).toBe(1);
    expect(dotIndex(460, 300, 3)).toBe(2);
  });
  it("nunca se pasa de la última", () => {
    expect(dotIndex(9999, 300, 3)).toBe(2);
  });
  it("sin ancho (ficha cerrada) es 0", () => {
    expect(dotIndex(10, 0, 3)).toBe(0);
  });
  it("nunca baja de 0", () => {
    expect(dotIndex(-50, 300, 3)).toBe(0);
  });
});

describe("photosForColor", () => {
  const p = {
    imagenes: ["a", "b", "c", "d"],
    fotosPorColor: { Negro: ["a"], Rojo: ["b", "c"] },
  };
  it("las fotos de ese color más las de «Todos», en el orden de siempre", () => {
    expect(photosForColor(p, "Negro")).toEqual(["a", "d"]);
    expect(photosForColor(p, "Rojo")).toEqual(["b", "c", "d"]);
  });
  it("un color sin fotos propias muestra las de «Todos»", () => {
    expect(photosForColor(p, "Verde")).toEqual(["d"]);
  });
  it("si no queda ninguna, se ven todas", () => {
    const solo = { imagenes: ["a", "b"], fotosPorColor: { Negro: ["a", "b"] } };
    expect(photosForColor(solo, "Rojo")).toEqual(["a", "b"]);
  });
  it("sin color elegido, o sin fotos por color, se ven todas", () => {
    expect(photosForColor(p, null)).toEqual(["a", "b", "c", "d"]);
    expect(
      photosForColor({ imagenes: ["a", "b"], fotosPorColor: {} }, "Negro"),
    ).toEqual(["a", "b"]);
  });
});
