import { describe, expect, it } from "vitest";
import { CATEGORY_SUGGESTIONS } from "./categories.js";

describe("category suggestions", () => {
  it("are nine, none longer than 40 characters", () => {
    expect(CATEGORY_SUGGESTIONS).toEqual([
      "Ropa",
      "Calzado",
      "Accesorios",
      "Belleza",
      "Hogar",
      "Pan",
      "Postres",
      "Bebidas",
      "Otros",
    ]);
    for (const c of CATEGORY_SUGGESTIONS) {
      expect(c.length).toBeLessThanOrEqual(40);
    }
  });
});
