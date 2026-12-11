import { describe, expect, it } from "vitest";
import {
  buildCartOptions,
  firstAvailableOption,
  isColorSoldOut,
  isSoldOut,
} from "./option-chips.ts";

describe("firstAvailableOption", () => {
  it("salta las tallas agotadas", () => {
    expect(firstAvailableOption(["S", "M"], ["S"])).toBe("M");
  });
  it("sin agotadas, la primera", () => {
    expect(firstAvailableOption(["S", "M"], [])).toBe("S");
  });
  it("todas agotadas o sin opciones: vacío", () => {
    expect(firstAvailableOption(["S"], ["S"])).toBe("");
    expect(firstAvailableOption([], [])).toBe("");
  });
});

describe("isSoldOut", () => {
  it("marca la combinación color + talla en 0", () => {
    expect(isSoldOut(["Negro|M"], "Negro", "M")).toBe(true);
  });
  it("la misma talla en otro color no está agotada", () => {
    expect(isSoldOut(["Negro|M"], "Rojo", "M")).toBe(false);
  });
  it("sin color (producto de siempre) mira la talla sola", () => {
    expect(isSoldOut(["M"], null, "M")).toBe(true);
    expect(isSoldOut(["M"], null, "S")).toBe(false);
  });
  it("sin talla mira el color solo", () => {
    expect(isSoldOut(["Negro"], "Negro", null)).toBe(true);
  });
});

describe("isColorSoldOut", () => {
  it("con tallas, el color se agota cuando todas sus tallas están en 0", () => {
    expect(isColorSoldOut(["Negro|S", "Negro|M"], "Negro", ["S", "M"])).toBe(
      true,
    );
    expect(isColorSoldOut(["Negro|S"], "Negro", ["S", "M"])).toBe(false);
  });
  it("sin tallas, mira el color solo", () => {
    expect(isColorSoldOut(["Rojo"], "Rojo", [])).toBe(true);
    expect(isColorSoldOut([], "Rojo", [])).toBe(false);
  });
});

describe("buildCartOptions", () => {
  it("color y talla van como { color, talla }", () => {
    expect(buildCartOptions("Negro", "M", "")).toEqual({
      color: "Negro",
      talla: "M",
    });
  });
  it("solo color o solo talla manda solo lo que hay", () => {
    expect(buildCartOptions("Negro", "", "")).toEqual({ color: "Negro" });
    expect(buildCartOptions("", "M", "")).toEqual({ talla: "M" });
  });
  it("un producto viejo sin colores se pide igual que hoy: { opcion }", () => {
    expect(buildCartOptions("", "", "M")).toEqual({ opcion: "M" });
  });
  it("sin nada elegido no manda opciones", () => {
    expect(buildCartOptions("", "", "")).toBeUndefined();
  });
});
