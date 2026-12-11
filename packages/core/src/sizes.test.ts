import { describe, expect, it } from "vitest";
import {
  SIZE_LIMITS,
  addSize,
  sizeRange,
  sizesAreValid,
  sortSizes,
} from "./sizes.js";

describe("addSize", () => {
  it("recorta y junta los espacios", () => {
    expect(addSize(["S"], "  Talla   única ")).toEqual({
      sizes: ["S", "Talla única"],
      error: null,
    });
  });
  it("«m» y «M» cuentan como repetida y la lista queda igual", () => {
    expect(addSize(["M"], "m")).toEqual({ sizes: ["M"], error: "repeated" });
  });
  it("vacía da empty", () => {
    expect(addSize(["M"], "   ")).toEqual({ sizes: ["M"], error: "empty" });
  });
  it("13 letras dan too_long; 12 valen", () => {
    expect(addSize([], "a".repeat(13))).toEqual({
      sizes: [],
      error: "too_long",
    });
    expect(addSize([], "a".repeat(12)).error).toBeNull();
  });
  it("la talla 21 da too_many", () => {
    const twenty = sizeRange(1, 20);
    expect(twenty).toHaveLength(SIZE_LIMITS.max);
    expect(addSize(twenty, "21")).toEqual({ sizes: twenty, error: "too_many" });
  });
});

describe("sizeRange", () => {
  it("del 35 al 44 da 10 tallas", () => {
    const r = sizeRange(35, 44);
    expect(r).toHaveLength(10);
    expect(r[0]).toBe("35");
    expect(r[9]).toBe("44");
  });
  it("rangos al revés, con cero o de más de 20 dan []", () => {
    expect(sizeRange(44, 35)).toEqual([]);
    expect(sizeRange(0, 5)).toEqual([]);
    expect(sizeRange(1, 30)).toEqual([]);
    expect(sizeRange(1.5, 4)).toEqual([]);
  });
});

describe("sortSizes", () => {
  it("fijas, luego números de menor a mayor, luego el resto en su orden", () => {
    expect(sortSizes(["42", "S", "XL", "Única", "36", "M"])).toEqual([
      "S",
      "M",
      "XL",
      "36",
      "42",
      "Única",
    ]);
  });
  it("no cambia la lista original", () => {
    const input = ["M", "S"];
    sortSizes(input);
    expect(input).toEqual(["M", "S"]);
  });
});

describe("sizesAreValid", () => {
  it("acepta tallas viejas («Única», «38») y la lista vacía", () => {
    expect(sizesAreValid(["Única", "38"])).toBe(true);
    expect(sizesAreValid([])).toBe(true);
  });
  it("rechaza 21 tallas, una de 13 letras, repetidas o vacías", () => {
    expect(sizesAreValid(sizeRange(1, 20).concat("21"))).toBe(false);
    expect(sizesAreValid(["a".repeat(13)])).toBe(false);
    expect(sizesAreValid(["M", "m"])).toBe(false);
    expect(sizesAreValid([" "])).toBe(false);
  });
});
