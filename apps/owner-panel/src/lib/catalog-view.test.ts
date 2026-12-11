import { describe, expect, it } from "vitest";
import {
  CATALOG_PAGE,
  categorySuggestions,
  isLowStock,
  lowStockNames,
  lowStockText,
  pageSlice,
  photoErrorText,
  photoQuotaText,
  photosSkippedText,
  productErrorText,
  searchProducts,
  stockText,
} from "./catalog-view";

describe("productErrorText", () => {
  it("dice qué campo falta, en español claro", () => {
    expect(productErrorText("name")).toBe("Escribe el nombre del producto.");
    expect(productErrorText("price")).toBe("El precio debe ser mayor que 0.");
    expect(productErrorText("category")).toBe(
      "Escribe una categoría (hasta 40 letras).",
    );
    expect(productErrorText("photo")).toBe(
      "Sube al menos una foto antes de guardar el producto.",
    );
    expect(productErrorText("photo_count")).toBe(
      "Un producto lleva hasta 6 fotos.",
    );
    expect(productErrorText("option_stock")).toBe(
      "Escribe cuántas hay en cada cuadro (0 si no tienes).",
    );
    expect(productErrorText("stock")).toBe(
      "La cantidad no puede ser negativa.",
    );
  });
});

describe("textos de fotos", () => {
  it("avisa cuántas fotos no cupieron", () => {
    expect(photosSkippedText(1)).toBe(
      "Solo caben 6 fotos por producto: 1 no se agregó.",
    );
    expect(photosSkippedText(2)).toBe(
      "Solo caben 6 fotos por producto: 2 no se agregaron.",
    );
  });
  it("avisa del tope de fotos del negocio", () => {
    expect(photoQuotaText()).toBe(
      "Tu tienda llegó al tope de 300 fotos. Borra fotos de productos que ya no vendes o escríbele a la agencia.",
    );
  });
});

describe("categorySuggestions", () => {
  it("pone primero las del negocio y luego las sugeridas, sin repetir", () => {
    const out = categorySuggestions([
      { category: "Gorras" },
      { category: "ropa" },
      { category: null },
    ]);
    expect(out.slice(0, 2)).toEqual(["Gorras", "ropa"]);
    expect(out).not.toContain("Ropa");
    expect(out).toContain("Calzado");
    expect(new Set(out).size).toBe(out.length);
  });
});

const one = (stock: number | null) => ({
  stock,
  optionStock: null,
  options: {},
});

describe("stockText", () => {
  it("distingue sin control, agotado y cantidad", () => {
    expect(stockText(one(null))).toBe("Sin control de cantidad");
    expect(stockText(one(0))).toBe("Agotado");
    expect(stockText(one(7))).toBe("Quedan 7");
  });
  it("con tallas dice cuántas quedan de cada una y cuáles se agotaron", () => {
    const options = { Opciones: ["S", "M", "L"] };
    expect(
      stockText({ stock: 6, optionStock: { L: 1, M: 2, S: 3 }, options }),
    ).toBe("Quedan 6 (S 3 · M 2 · L 1)");
    expect(
      stockText({ stock: 5, optionStock: { L: 0, M: 2, S: 3 }, options }),
    ).toBe("Quedan 5 (S 3 · M 2 · L 0) · Agotadas: L");
    expect(
      stockText({ stock: 0, optionStock: { L: 0, M: 0, S: 0 }, options }),
    ).toBe("Agotado");
  });
});

describe("stockText con colores", () => {
  const options = { Opciones: ["S", "M"], Colores: ["Negro", "Rojo"] };
  it("dice cuántas quedan y cuáles variantes se agotaron", () => {
    expect(
      stockText({
        stock: 7,
        optionStock: { "Negro|S": 3, "Negro|M": 0, "Rojo|S": 4, "Rojo|M": 0 },
        options,
      }),
    ).toBe("Quedan 7 · Agotados: Negro M, Rojo M");
  });
  it("sin agotados solo dice cuántas quedan", () => {
    expect(
      stockText({
        stock: 10,
        optionStock: { "Negro|S": 3, "Negro|M": 2, "Rojo|S": 4, "Rojo|M": 1 },
        options,
      }),
    ).toBe("Quedan 10");
  });
  it("colores sin tallas: agotados por color", () => {
    expect(
      stockText({
        stock: 2,
        optionStock: { Negro: 2, Rojo: 0 },
        options: { Colores: ["Negro", "Rojo"] },
      }),
    ).toBe("Quedan 2 · Agotados: Rojo");
  });
  it("todo en 0 sigue diciendo Agotado", () => {
    expect(
      stockText({
        stock: 0,
        optionStock: { "Negro|S": 0, "Negro|M": 0, "Rojo|S": 0, "Rojo|M": 0 },
        options,
      }),
    ).toBe("Agotado");
  });
});

describe("photoErrorText", () => {
  it("explica foto pesada y foto ilegible", () => {
    expect(photoErrorText("too_large")).toBe(
      "La foto es muy pesada. Prueba con otra o con menos resolución.",
    );
    expect(photoErrorText("unreadable")).toBe(
      "No pudimos leer esa foto. Prueba con otra.",
    );
  });
});

describe("searchProducts", () => {
  const products = [
    { sku: "PAN-001", name: "Pan de masa madre" },
    { sku: "ROPA-002", name: "Camisa Bordada" },
    { sku: "OTRO-003", name: "Café molido" },
  ];

  it("busca en el nombre sin importar mayúsculas ni acentos", () => {
    expect(searchProducts(products, "PAN").map((p) => p.sku)).toEqual([
      "PAN-001",
    ]);
    expect(searchProducts(products, "cafe").map((p) => p.sku)).toEqual([
      "OTRO-003",
    ]);
  });

  it("busca también en el código", () => {
    expect(searchProducts(products, "ropa-002")).toHaveLength(1);
  });

  it("sin texto devuelve todo, y sin coincidencias devuelve nada", () => {
    expect(searchProducts(products, "  ")).toHaveLength(3);
    expect(searchProducts(products, "zapato")).toEqual([]);
  });
});

describe("pageSlice", () => {
  const many = Array.from({ length: 45 }, (_, i) => i);
  it("muestra 20 de 45 y dice cuántos quedan", () => {
    expect(CATALOG_PAGE).toBe(20);
    const r = pageSlice(many, 20);
    expect(r.items).toHaveLength(20);
    expect(r.rest).toBe(25);
  });
  it("con 40 mostrados quedan 5", () => {
    const r = pageSlice(many, 40);
    expect(r.items).toHaveLength(40);
    expect(r.rest).toBe(5);
  });
  it("con pocos productos no queda nada", () => {
    const r = pageSlice([1, 2, 3, 4, 5, 6, 7], 20);
    expect(r.items).toHaveLength(7);
    expect(r.rest).toBe(0);
  });
});

describe("isLowStock", () => {
  it("avisa solo si hay cuenta, hay umbral y la cantidad es menor", () => {
    expect(isLowStock({ stock: 2, lowStockAlert: 3 })).toBe(true);
    expect(isLowStock({ stock: 3, lowStockAlert: 3 })).toBe(false);
    expect(isLowStock({ stock: null, lowStockAlert: 3 })).toBe(false);
    expect(isLowStock({ stock: 0, lowStockAlert: null })).toBe(false);
  });
});

describe("lowStockText", () => {
  it("lista los nombres, hasta 3", () => {
    expect(lowStockText(["Jean"])).toBe("Te quedan pocas: Jean");
    expect(lowStockText(["Jean", "Blusa lino"])).toBe(
      "Te quedan pocas: Jean, Blusa lino",
    );
  });
  it("con más de 3 nombres, dice cuántos más", () => {
    expect(
      lowStockText(["Jean", "Blusa lino", "Falda", "Gorra", "Bolso"]),
    ).toBe("Te quedan pocas: Jean, Blusa lino, Falda y 2 más");
  });
});

describe("lowStockNames", () => {
  it("toma los productos activos con poco stock, en su orden", () => {
    const list = [
      { name: "Jean", active: true, stock: 1, lowStockAlert: 3 },
      { name: "Oculto", active: false, stock: 1, lowStockAlert: 3 },
      { name: "Blusa", active: true, stock: 9, lowStockAlert: 3 },
      { name: "Falda", active: true, stock: 0, lowStockAlert: 2 },
    ];
    expect(lowStockNames(list)).toEqual(["Jean", "Falda"]);
  });
});
