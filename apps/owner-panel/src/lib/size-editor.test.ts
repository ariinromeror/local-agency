import { describe, expect, it } from "vitest";
import {
  addRangeSizes,
  addTypedSize,
  dropSize,
  toggleSize,
} from "./size-editor";

describe("addTypedSize", () => {
  it("agrega una talla propia y la deja ordenada", () => {
    const out = addTypedSize(["M"], " 38 ");
    expect(out).toEqual({ sizes: ["M", "38"], message: "" });
  });
  it("dice por qué no pudo", () => {
    expect(addTypedSize(["M"], "m").message).toBe("Esa talla ya está.");
    expect(addTypedSize([], "").message).toBe("Escribe una talla.");
    expect(addTypedSize([], "x".repeat(13)).message).toBe(
      "La talla puede tener hasta 12 letras.",
    );
  });
  it("no pasa de 20 tallas", () => {
    const twenty = Array.from({ length: 20 }, (_, i) => String(30 + i));
    const out = addTypedSize(twenty, "99");
    expect(out.sizes).toEqual(twenty);
    expect(out.message).toBe("Máximo 20 tallas");
  });
});

describe("addRangeSizes", () => {
  it("agrega «del 35 al 44»", () => {
    const out = addRangeSizes([], "35", "44");
    expect(out.sizes).toHaveLength(10);
    expect(out.sizes[0]).toBe("35");
    expect(out.sizes[9]).toBe("44");
    expect(out.message).toBe("");
  });
  it("respeta las que ya estaban y no repite", () => {
    const out = addRangeSizes(["S", "36"], "35", "37");
    expect(out.sizes).toEqual(["S", "35", "36", "37"]);
  });
  it("avisa con números malos", () => {
    const out = addRangeSizes(["S"], "44", "35");
    expect(out.sizes).toEqual(["S"]);
    expect(out.message).toContain("dos números enteros");
  });
  it("no deja pasar de 20 y no agrega nada a medias", () => {
    const eleven = Array.from({ length: 11 }, (_, i) => `T${i}`);
    const out = addRangeSizes(eleven, "35", "44");
    expect(out.sizes).toEqual(eleven);
    expect(out.message).toBe("Máximo 20 tallas");
  });
});

describe("toggleSize", () => {
  it("marca y desmarca una talla fija", () => {
    const on = toggleSize({ sizes: [], cells: {} }, "M", true);
    expect(on.state.sizes).toEqual(["M"]);
    const off = toggleSize({ sizes: ["M"], cells: { M: "3" } }, "M", false);
    expect(off.state).toEqual({ sizes: [], cells: {} });
  });
});

describe("dropSize", () => {
  it("quita la talla y sus cantidades, con y sin color", () => {
    const out = dropSize(
      {
        sizes: ["S", "38"],
        cells: { "Negro|38": "2", "Rojo|38": "1", "Negro|S": "4", "38": "9" },
      },
      "38",
    );
    expect(out.sizes).toEqual(["S"]);
    expect(out.cells).toEqual({ "Negro|S": "4" });
  });
  it("no toca las cantidades de un color que se llama igual que la talla", () => {
    const out = dropSize({ sizes: ["S"], cells: { "S|M": "1" } }, "S");
    expect(out.cells).toEqual({ "S|M": "1" });
  });
});
