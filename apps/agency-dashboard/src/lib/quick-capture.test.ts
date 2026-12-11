import { describe, expect, it } from "vitest";
import type {
  FormValues,
  ProductBody,
} from "@local-saas-engine/core/product-form";
import {
  draftKey,
  duplicateOf,
  loadDraft,
  nextBlank,
  productToForm,
  saveDraft,
  toImportRow,
} from "./quick-capture";
import type { AdminProduct } from "./api";

const filled: FormValues = {
  name: "Jean azul",
  price: "18",
  salePrice: "15",
  lowStockAlert: "3",
  category: "Jeans",
  description: "Corte recto",
  sizes: ["S", "M"],
  colors: ["Negro", "Azul"],
  imageUrls: ["https://x/a.jpg", "https://x/b.jpg"],
  imageColors: { "https://x/a.jpg": "Negro" },
  stock: "7",
  noStockControl: false,
  optionStock: { "Negro|S": "3", "Azul|M": "4" },
  active: true,
};

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

describe("nextBlank", () => {
  it("conserva categoría y precio", () => {
    const next = nextBlank(filled);
    expect(next.category).toBe("Jeans");
    expect(next.price).toBe("18");
  });

  it("conserva las tallas (no las cantidades)", () => {
    const next = nextBlank(filled);
    expect(next.sizes).toEqual(["S", "M"]);
    expect(next.sizes).not.toBe(filled.sizes);
    expect(next.optionStock).toEqual({});
  });

  it("vacía nombre, fotos, colores y cantidades", () => {
    const next = nextBlank(filled);
    expect(next.name).toBe("");
    expect(next.imageUrls).toEqual([]);
    expect(next.imageColors).toEqual({});
    expect(next.colors).toEqual([]);
    expect(next.optionStock).toEqual({});
    expect(next.stock).toBe("");
    expect(next.salePrice).toBe("");
    expect(next.lowStockAlert).toBe("");
    expect(next.description).toBe("");
  });

  it("el producto nuevo sale activo y con control de cantidad", () => {
    const next = nextBlank({ ...filled, active: false, noStockControl: true });
    expect(next.active).toBe(true);
    expect(next.noStockControl).toBe(false);
  });
});

describe("duplicateOf", () => {
  it("conserva todo salvo las fotos", () => {
    const copy = duplicateOf(filled);
    expect(copy.imageUrls).toEqual([]);
    expect(copy.imageColors).toEqual({});
    expect({ ...copy, imageUrls: [], imageColors: {} }).toEqual({
      ...filled,
      imageUrls: [],
      imageColors: {},
    });
  });

  it("no comparte listas ni mapas con el original", () => {
    const copy = duplicateOf(filled);
    copy.colors.push("Rojo");
    copy.optionStock["Rojo|S"] = "1";
    expect(filled.colors).toEqual(["Negro", "Azul"]);
    expect(filled.optionStock["Rojo|S"]).toBeUndefined();
  });
});

describe("borrador", () => {
  it("la clave lleva el negocio", () => {
    expect(draftKey("abc")).toBe("crm-borrador:abc");
  });

  it("lo guardado se lee igual", () => {
    const storage = memoryStorage();
    saveDraft(storage, "t1", filled);
    expect(loadDraft(storage, "t1")).toEqual(filled);
  });

  it("no mezcla borradores de dos negocios", () => {
    const storage = memoryStorage();
    saveDraft(storage, "t1", filled);
    expect(loadDraft(storage, "t2")).toBeNull();
  });

  it.each([
    ["no es JSON", "{roto"],
    ["no es un objeto", "[1,2]"],
    ["falta un campo", JSON.stringify({ name: "x" })],
    [
      "un campo tiene el tipo malo",
      JSON.stringify({ ...filled, colors: "Negro" }),
    ],
    [
      "las cantidades no son texto",
      JSON.stringify({ ...filled, optionStock: { S: 3 } }),
    ],
  ])("borrador inválido (%s) → null", (_name, text) => {
    const storage = memoryStorage({ [draftKey("t1")]: text });
    expect(loadDraft(storage, "t1")).toBeNull();
  });

  it("sin nada guardado → null", () => {
    expect(loadDraft(memoryStorage(), "t1")).toBeNull();
  });
});

describe("toImportRow", () => {
  const body: ProductBody = {
    name: "Jean azul",
    priceMinor: 1800,
    salePriceMinor: null,
    lowStockAlert: null,
    category: "Jeans",
    description: "",
    options: { Colores: ["Negro"] },
    imageUrls: ["https://x/a.jpg"],
    imageColors: {},
    active: true,
    optionStock: { Negro: 3 },
    expectedUpdatedAt: null,
  };

  it("sin SKU escrito no manda `sku` (la base lo genera)", () => {
    const row = toImportRow(body, "");
    expect("sku" in row).toBe(false);
    expect(toImportRow(body, "   ")).not.toHaveProperty("sku");
  });

  it("con SKU escrito lo manda limpio", () => {
    expect(toImportRow(body, " jean-014 ").sku).toBe("jean-014");
  });

  it("copia el cuerpo tal cual", () => {
    const row = toImportRow(body, "");
    expect(row.name).toBe("Jean azul");
    expect(row.priceMinor).toBe(1800);
    expect(row.optionStock).toEqual({ Negro: 3 });
    expect(row.expectedUpdatedAt).toBeNull();
  });
});

describe("productToForm", () => {
  const p: AdminProduct = {
    sku: "JEAN-001",
    name: "Jean azul",
    priceMinor: 1850,
    category: "Jeans",
    description: "Corte recto",
    options: { Opciones: ["S", "M", "Única"], Colores: ["Negro", "Azul"] },
    imageUrls: ["https://x/a.jpg"],
    active: false,
    stock: 7,
    optionStock: { "Negro|S": 3, "Azul|M": 4 },
    salePriceMinor: 1500,
    lowStockAlert: 2,
    imageColors: { "https://x/a.jpg": "Negro" },
    updatedAt: "t1",
  };

  it("pasa cada dato a texto como lo escribe la persona", () => {
    const f = productToForm(p);
    expect(f).toMatchObject({
      name: "Jean azul",
      price: "18,50",
      salePrice: "15,00",
      lowStockAlert: "2",
      category: "Jeans",
      description: "Corte recto",
      colors: ["Negro", "Azul"],
      imageUrls: ["https://x/a.jpg"],
      imageColors: { "https://x/a.jpg": "Negro" },
      optionStock: { "Negro|S": "3", "Azul|M": "4" },
      active: false,
    });
    expect(f.sizes).toEqual(["S", "M", "Única"]);
  });

  it("sin oferta, sin aviso, sin categoría ni opciones: campos vacíos", () => {
    const f = productToForm({
      ...p,
      salePriceMinor: null,
      lowStockAlert: null,
      category: null,
      options: {},
      optionStock: null,
    });
    expect(f.salePrice).toBe("");
    expect(f.lowStockAlert).toBe("");
    expect(f.category).toBe("");
    expect(f.colors).toEqual([]);
    expect(f.sizes).toEqual([]);
    expect(f.stock).toBe("7");
    expect(f.noStockControl).toBe(false);
  });

  it("sin control de cantidad (stock null y sin mapa) marca la casilla", () => {
    const f = productToForm({
      ...p,
      stock: null,
      optionStock: null,
      options: {},
    });
    expect(f.noStockControl).toBe(true);
    expect(f.stock).toBe("");
  });

  it("no comparte listas con el producto original", () => {
    const f = productToForm(p);
    f.colors.push("Rojo");
    expect(p.options.Colores).toEqual(["Negro", "Azul"]);
  });
});
