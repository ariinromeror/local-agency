import { describe, expect, it } from "vitest";
import type { AdminProduct } from "./api";
import { categoryCounts, categoryProblem, renameRows } from "./category-view";

function product(over: Partial<AdminProduct> = {}): AdminProduct {
  return {
    sku: "JEAN-001",
    name: "Jean azul",
    priceMinor: 1800,
    category: "Jeans",
    description: "Corte recto",
    options: {},
    imageUrls: ["https://x/a.jpg"],
    active: true,
    stock: 5,
    optionStock: null,
    salePriceMinor: null,
    lowStockAlert: null,
    imageColors: {},
    updatedAt: "2026-11-18T10:00:00Z",
    ...over,
  };
}

const list = [
  product({ sku: "J1" }),
  product({ sku: "J2", active: false, priceMinor: 2500 }),
  product({ sku: "J3" }),
  product({ sku: "C1", category: "Camisas" }),
  product({ sku: "R1", category: "Ropa" }),
  product({ sku: "N1", category: "" }),
];

describe("categoryCounts", () => {
  it("cuenta los productos de cada categoría, en orden alfabético", () => {
    expect(categoryCounts(list)).toEqual([
      { name: "Camisas", count: 1 },
      { name: "Jeans", count: 3 },
      { name: "Ropa", count: 1 },
    ]);
  });

  it("no cuenta los productos sin categoría", () => {
    expect(categoryCounts([product({ category: "" })])).toEqual([]);
  });
});

describe("categoryProblem", () => {
  it("acepta un nombre normal", () => {
    expect(categoryProblem("Pantalones")).toBeNull();
  });

  it("rechaza vacío o solo espacios", () => {
    const text = "Categoría: obligatoria, hasta 40 letras.";
    expect(categoryProblem("")).toBe(text);
    expect(categoryProblem("   ")).toBe(text);
  });

  it("rechaza 41 letras y acepta 40", () => {
    expect(categoryProblem("a".repeat(41))).toBe(
      "Categoría: obligatoria, hasta 40 letras.",
    );
    expect(categoryProblem("a".repeat(40))).toBeNull();
  });
});

describe("renameRows", () => {
  it("devuelve una fila por producto de la categoría, con precio y estado intactos", () => {
    const rows = renameRows(list, "Jeans", "Pantalones");
    expect(rows.map((r) => r.sku)).toEqual(["J1", "J2", "J3"]);
    expect(rows.every((r) => r.category === "Pantalones")).toBe(true);
    const hidden = rows.find((r) => r.sku === "J2");
    expect(hidden?.active).toBe(false);
    expect(hidden?.priceMinor).toBe(2500);
  });

  it("no toca los productos de otras categorías", () => {
    const rows = renameRows(list, "Jeans", "Pantalones");
    expect(rows.some((r) => r.sku === "C1" || r.sku === "R1")).toBe(false);
  });

  it("une con una categoría que ya existe aunque se escriba distinto", () => {
    const rows = renameRows(list, "Camisas", "ropa");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.category).toBe("Ropa");
  });

  it("permite cambiar solo las mayúsculas de la propia categoría", () => {
    const rows = renameRows(list, "Jeans", "JEANS");
    expect(rows).toHaveLength(3);
    expect(rows[0]?.category).toBe("JEANS");
  });

  it("devuelve la lista vacía si la categoría no existe", () => {
    expect(renameRows(list, "Zapatos", "Calzado")).toEqual([]);
  });
});
