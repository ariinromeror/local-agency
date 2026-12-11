import { describe, expect, it } from "vitest";
import { heroTitle, keepLastWordsTogether, splitBrand } from "./hero-copy";

describe("keepLastWordsTogether", () => {
  it("une las dos últimas palabras con un espacio que no se corta", () => {
    expect(keepLastWordsTogether("horneado cada mañana.")).toBe(
      "horneado cada mañana.",
    );
  });

  it("una sola palabra queda igual", () => {
    expect(keepLastWordsTogether("Horno")).toBe("Horno");
  });
});

describe("heroTitle", () => {
  it("toma la primera parte del lema, hasta la primera coma o punto", () => {
    expect(
      heroTitle(
        "Pan de masa madre horneado cada mañana, pasteles del día y café de la casa. Haz tu pedido.",
        "Horno del Barrio",
      ),
    ).toBe("Pan de masa madre horneado cada mañana.");
  });

  it("un lema corto sin coma queda entero, con su punto", () => {
    expect(heroTitle("Pan y pasteles del día", "Horno")).toBe(
      "Pan y pasteles del día.",
    );
    expect(heroTitle("Cortes a tu medida.", "Barbería")).toBe(
      "Cortes a tu medida.",
    );
  });

  it("si la primera parte es muy larga o no hay lema, usa el nombre del negocio", () => {
    expect(heroTitle("", "Horno del Barrio")).toBe("Horno del Barrio");
    expect(heroTitle("a".repeat(80), "Horno del Barrio")).toBe(
      "Horno del Barrio",
    );
  });
});

describe("splitBrand", () => {
  it("parte el nombre en primera palabra y resto", () => {
    expect(splitBrand("Boutique Aurora")).toEqual({
      first: "Boutique",
      rest: "Aurora",
    });
  });

  it("un nombre de una palabra no tiene resto", () => {
    expect(splitBrand("Aurora")).toEqual({ first: "Aurora", rest: "" });
  });

  it("recorta y colapsa los espacios", () => {
    expect(splitBrand("  La  Casa  de Ana ")).toEqual({
      first: "La",
      rest: "Casa de Ana",
    });
  });

  it("un nombre vacío da dos cadenas vacías", () => {
    expect(splitBrand("")).toEqual({ first: "", rest: "" });
  });
});
