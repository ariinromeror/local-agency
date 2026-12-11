import { describe, expect, it } from "vitest";
import {
  addPhotos,
  clearColorFromPhotos,
  makeCover,
  removePhoto,
  removePhotoColor,
  setPhotoColor,
} from "./photo-list";

describe("addPhotos", () => {
  it("agrega las que caben y cuenta las que no", () => {
    expect(addPhotos(["a", "b", "c"], ["d", "e", "f", "g"])).toEqual({
      list: ["a", "b", "c", "d", "e", "f"],
      skipped: 1,
    });
  });
  it("de 7 a la vez entran 6", () => {
    const out = addPhotos([], ["1", "2", "3", "4", "5", "6", "7"]);
    expect(out.list).toHaveLength(6);
    expect(out.skipped).toBe(1);
  });
  it("respeta un tope distinto", () => {
    expect(addPhotos(["a"], ["b", "c"], 2)).toEqual({
      list: ["a", "b"],
      skipped: 1,
    });
  });
});

describe("removePhoto", () => {
  it("quita la foto y la siguiente pasa a portada", () => {
    expect(removePhoto(["a", "b", "c"], 0)).toEqual(["b", "c"]);
  });
  it("un índice fuera de rango deja la lista igual", () => {
    expect(removePhoto(["a", "b"], 5)).toEqual(["a", "b"]);
    expect(removePhoto(["a", "b"], -1)).toEqual(["a", "b"]);
  });
});

describe("makeCover", () => {
  it("la elegida pasa a la posición 0 y las demás conservan su orden", () => {
    expect(makeCover(["a", "b", "c"], 2)).toEqual(["c", "a", "b"]);
  });
  it("un índice fuera de rango deja la lista igual", () => {
    expect(makeCover(["a", "b"], 9)).toEqual(["a", "b"]);
  });
});

describe("removePhotoColor", () => {
  it("al quitar una foto se va su color y los demás quedan", () => {
    expect(removePhotoColor({ a: "Rojo", b: "Negro" }, "a")).toEqual({
      b: "Negro",
    });
  });
  it("una foto sin color deja el mapa igual", () => {
    expect(removePhotoColor({ b: "Negro" }, "a")).toEqual({ b: "Negro" });
  });
});

describe("clearColorFromPhotos", () => {
  it("al quitar un color, sus fotos vuelven a «Todos» (no se borran)", () => {
    expect(
      clearColorFromPhotos({ a: "Rojo", b: "Negro", c: "Rojo" }, "Rojo"),
    ).toEqual({ b: "Negro" });
  });
});

describe("setPhotoColor", () => {
  it("asigna un color a una foto", () => {
    expect(setPhotoColor({}, "a", "Rojo")).toEqual({ a: "Rojo" });
  });
  it("«Todos» (vacío) quita la entrada", () => {
    expect(setPhotoColor({ a: "Rojo", b: "Negro" }, "a", "")).toEqual({
      b: "Negro",
    });
  });
});
