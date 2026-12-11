import { describe, expect, it } from "vitest";
import type { AdminProduct } from "./api";
import {
  PAGE_SIZE,
  bulkEdit,
  categoriesOf,
  chunkSkus,
  deleteNeedsWord,
  deleteResultText,
  deleteSummaryText,
  droppedOffers,
  filterProducts,
  isSoldOut,
  page,
} from "./product-list";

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

const none = { text: "", category: null, soldOut: false, hidden: false };

describe("filterProducts", () => {
  const list = [
    product({ sku: "JEAN-001", name: "Jeán azul" }),
    product({ sku: "CAMI-001", name: "Camisa", category: "Camisas" }),
    product({
      sku: "CAMI-002",
      name: "Camisa vieja",
      category: "Camisas",
      active: false,
    }),
    product({ sku: "ZAPA-001", name: "Zapato", category: "Calzado", stock: 0 }),
  ];

  it("sin filtros devuelve todo", () => {
    expect(filterProducts(list, none)).toHaveLength(4);
  });

  it("«jean» encuentra «Jeán azul» (sin tildes ni mayúsculas) y por SKU", () => {
    expect(
      filterProducts(list, { ...none, text: "jean" }).map((p) => p.sku),
    ).toEqual(["JEAN-001"]);
    expect(
      filterProducts(list, { ...none, text: "CAMI-002" }).map((p) => p.sku),
    ).toEqual(["CAMI-002"]);
  });

  it("filtra por categoría exacta", () => {
    expect(filterProducts(list, { ...none, category: "Camisas" })).toHaveLength(
      2,
    );
  });

  it("agotados: solo los agotados", () => {
    expect(
      filterProducts(list, { ...none, soldOut: true }).map((p) => p.sku),
    ).toEqual(["ZAPA-001"]);
  });

  it("ocultos: solo los ocultos", () => {
    expect(
      filterProducts(list, { ...none, hidden: true }).map((p) => p.sku),
    ).toEqual(["CAMI-002"]);
  });

  it("los filtros se combinan", () => {
    expect(
      filterProducts(list, { ...none, text: "camisa", hidden: true }),
    ).toHaveLength(1);
    expect(
      filterProducts(list, { ...none, text: "camisa", soldOut: true }),
    ).toHaveLength(0);
  });
});

describe("isSoldOut", () => {
  it("stock 0 es agotado", () => {
    expect(isSoldOut(product({ stock: 0 }))).toBe(true);
  });
  it("todas las variantes en 0 es agotado; una con cantidad no", () => {
    expect(
      isSoldOut(
        product({ stock: 0, optionStock: { "Negro|S": 0, "Azul|S": 0 } }),
      ),
    ).toBe(true);
    expect(
      isSoldOut(
        product({ stock: 2, optionStock: { "Negro|S": 0, "Azul|S": 2 } }),
      ),
    ).toBe(false);
  });
  it("sin control de cantidad no es agotado", () => {
    expect(isSoldOut(product({ stock: null, optionStock: null }))).toBe(false);
  });
});

describe("page", () => {
  const many = Array.from({ length: 45 }, (_, i) => product({ sku: `P-${i}` }));
  it("muestra de 20 en 20", () => {
    expect(PAGE_SIZE).toBe(20);
    expect(page(many, 1)).toHaveLength(20);
    expect(page(many, 2)).toHaveLength(40);
    expect(page(many, 3)).toHaveLength(45);
    expect(page(many, 9)).toHaveLength(45);
  });
});

describe("categoriesOf", () => {
  it("lista sin repetir y en orden alfabético, sin vacías", () => {
    expect(
      categoriesOf([
        product({ category: "Jeans" }),
        product({ category: "Camisas" }),
        product({ category: "Jeans" }),
        product({ category: null }),
      ]),
    ).toEqual(["Camisas", "Jeans"]);
  });
});

describe("bulkEdit", () => {
  const list = [
    product({ sku: "A-1", salePriceMinor: 1500, updatedAt: "t1" }),
    product({ sku: "B-1", name: "Otro", updatedAt: "t2" }),
    product({ sku: "C-1", name: "No elegido" }),
  ];

  it("solo devuelve los elegidos, en el orden de la lista", () => {
    expect(
      bulkEdit(list, ["B-1", "A-1"], { active: false }).map((r) => r.sku),
    ).toEqual(["A-1", "B-1"]);
  });

  it("ocultar pone active:false y no toca nada más", () => {
    const [a] = bulkEdit(list, ["A-1"], { active: false });
    expect(a).toMatchObject({
      sku: "A-1",
      name: "Jean azul",
      priceMinor: 1800,
      salePriceMinor: 1500,
      category: "Jeans",
      active: false,
      expectedUpdatedAt: "t1",
    });
  });

  it("no manda cantidades (la base las deja como están)", () => {
    const [a] = bulkEdit(list, ["A-1"], { active: true });
    expect(a).not.toHaveProperty("stock");
    expect(a).not.toHaveProperty("optionStock");
  });

  it("cambiar categoría solo cambia la categoría", () => {
    const [b] = bulkEdit(list, ["B-1"], { category: "Ropa" });
    expect(b?.category).toBe("Ropa");
    expect(b?.active).toBe(true);
    expect(b?.priceMinor).toBe(1800);
  });

  it("precio nuevo menor o igual a la oferta quita la oferta", () => {
    const [a] = bulkEdit(list, ["A-1"], { priceMinor: 1500 });
    expect(a?.priceMinor).toBe(1500);
    expect(a?.salePriceMinor).toBeNull();
  });

  it("precio nuevo mayor que la oferta la conserva", () => {
    const [a] = bulkEdit(list, ["A-1"], { priceMinor: 2000 });
    expect(a?.salePriceMinor).toBe(1500);
  });

  it("droppedOffers avisa de los productos que pierden su oferta", () => {
    expect(droppedOffers(list, ["A-1", "B-1"], 1500)).toEqual(["A-1"]);
    expect(droppedOffers(list, ["A-1", "B-1"], 2000)).toEqual([]);
  });
});

describe("deleteSummaryText", () => {
  it("says how many products and that it cannot be undone", () => {
    expect(deleteSummaryText(45)).toBe(
      "Vas a borrar 45 productos y sus fotos. No se puede deshacer.",
    );
  });
  it("uses the singular for one", () => {
    expect(deleteSummaryText(1)).toBe(
      "Vas a borrar 1 producto y sus fotos. No se puede deshacer.",
    );
  });
});

describe("deleteNeedsWord", () => {
  it("asks for the word from 20 products", () => {
    expect(deleteNeedsWord(19, 100)).toBe(false);
    expect(deleteNeedsWord(20, 100)).toBe(true);
  });
  it("asks for the word when everything is chosen, even if few", () => {
    expect(deleteNeedsWord(3, 3)).toBe(true);
  });
});

describe("deleteResultText", () => {
  it("reports only deleted when nothing was hidden", () => {
    expect(deleteResultText({ deleted: 42, archived: 0 })).toBe("Borrados 42.");
  });
  it("adds the hidden ones that already have orders", () => {
    expect(deleteResultText({ deleted: 42, archived: 3 })).toBe(
      "Borrados 42. 3 se ocultaron en vez de borrarse porque ya tienen pedidos.",
    );
  });
  it("says nothing was deleted when all were hidden", () => {
    expect(deleteResultText({ deleted: 0, archived: 3 })).toBe(
      "Nada se borró: 3 se ocultaron porque ya tienen pedidos.",
    );
  });
});

describe("chunkSkus", () => {
  it("splits in batches of 200", () => {
    const skus = Array.from({ length: 450 }, (_, i) => `S-${i}`);
    expect(chunkSkus(skus).map((b) => b.length)).toEqual([200, 200, 50]);
  });
});
