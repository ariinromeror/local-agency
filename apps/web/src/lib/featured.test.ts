import { describe, expect, it } from "vitest";
import { pickFeatured } from "./featured";

const p = (sku: string, categoria: string) => ({ sku, categoria });

describe("pickFeatured", () => {
  it("alterna categorías para que la portada muestre variedad", () => {
    const products = [
      p("PAN-01", "Pan"),
      p("PAN-02", "Pan"),
      p("PAN-03", "Pan"),
      p("PAST-01", "Pasteles"),
      p("PAST-02", "Pasteles"),
      p("BEB-01", "Bebidas"),
    ];
    expect(pickFeatured(products, 4).map((x) => x.sku)).toEqual([
      "PAN-01",
      "PAST-01",
      "BEB-01",
      "PAN-02",
    ]);
  });

  it("con pocos productos devuelve los que hay", () => {
    expect(pickFeatured([p("A", "x")], 4).map((x) => x.sku)).toEqual(["A"]);
    expect(pickFeatured([], 4)).toEqual([]);
  });
});
