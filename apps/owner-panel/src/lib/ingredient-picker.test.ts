import { describe, expect, it } from "vitest";
import {
  canCreate,
  matchIngredients,
  unitForWritten,
} from "./ingredient-picker";
import type { Ingredient } from "./ingredientes-data";

const ing = (name: string): Ingredient => ({
  id: name,
  name,
  unit: "kg",
  priceMinor: 100,
  yieldPct: 100,
  buyAt: null,
});
const all = [
  ing("Tomate"),
  ing("cebolla morada"),
  ing("Cebolla"),
  ing("Pollo"),
  ing("Aceite de oliva"),
  ing("Pan de cebolla"),
];

describe("matchIngredients", () => {
  it("«ceb» encuentra las dos cebollas, la que empieza igual primero", () => {
    expect(matchIngredients("ceb", all).map((i) => i.name)).toEqual([
      "cebolla morada",
      "Cebolla",
      "Pan de cebolla",
    ]);
  });
  it("sin acentos ni mayúsculas", () => {
    expect(matchIngredients("ACÉITE", all).map((i) => i.name)).toEqual([
      "Aceite de oliva",
    ]);
  });
  it("vacío no propone nada; máximo 6", () => {
    expect(matchIngredients("  ", all)).toEqual([]);
    const many = Array.from({ length: 9 }, (_, n) => ing(`Sal ${n}`));
    expect(matchIngredients("sal", many)).toHaveLength(6);
  });
  it("si el nombre exacto ya existe, aparece primero", () => {
    expect(matchIngredients("cebolla", all)[0]!.name).toBe("Cebolla");
  });
});

describe("canCreate", () => {
  it("propone crear solo si no existe ya con ese nombre", () => {
    expect(canCreate("cebolla", all)).toBe(false);
    expect(canCreate(" CEBOLLA ", all)).toBe(false);
    expect(canCreate("cebol", all)).toBe(true);
    expect(canCreate("  ", all)).toBe(false);
  });
});

describe("unitForWritten", () => {
  it("g y kg → kg; ml y l → l; el resto → ud", () => {
    expect(unitForWritten("g")).toBe("kg");
    expect(unitForWritten("kg")).toBe("kg");
    expect(unitForWritten("ml")).toBe("l");
    expect(unitForWritten("l")).toBe("l");
    expect(unitForWritten("ud")).toBe("ud");
    expect(unitForWritten(null)).toBe("ud");
  });
});
