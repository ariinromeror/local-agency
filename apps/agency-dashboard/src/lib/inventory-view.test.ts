import { describe, expect, it } from "vitest";
import type { AdminProduct, ImportResult } from "./api";
import {
  importErrorText,
  priceToText,
  problemText,
  rowErrorText,
  rowToSheetRow,
  summaryText,
} from "./inventory-view";

const product: AdminProduct = {
  sku: "ROPA-001",
  name: "Camisa",
  priceMinor: 350,
  category: "Ropa",
  description: "Lisa",
  options: { Opciones: ["S", "M"] },
  imageUrls: ["https://x/a.jpg"],
  active: true,
  stock: 5,
  optionStock: { S: 3, M: 2 },
  salePriceMinor: null,
  lowStockAlert: null,
  imageColors: {},
  updatedAt: "2026-11-13T10:00:00Z",
};

describe("priceToText", () => {
  it.each([
    [350, "3,50"],
    [1000, "10,00"],
    [5, "0,05"],
    [123456, "1234,56"],
  ])("%i centavos se ve %s", (minor, text) => {
    expect(priceToText(minor)).toBe(text);
  });
});

describe("rowToSheetRow", () => {
  it("pone cada dato en su columna, con la cantidad por talla", () => {
    expect(rowToSheetRow(product)).toEqual({
      sku: "ROPA-001",
      name: "Camisa",
      price: "3,50",
      category: "Ropa",
      options: "S, M",
      quantity: "S:3, M:2",
      description: "Lisa",
      imageUrls: ["https://x/a.jpg"],
    });
  });
  it("usa la cantidad total si no hay por talla y vacío si no hay control", () => {
    expect(
      rowToSheetRow({ ...product, optionStock: null, stock: 5 }).quantity,
    ).toBe("5");
    expect(
      rowToSheetRow({ ...product, optionStock: null, stock: null }).quantity,
    ).toBe("");
  });
  it("una categoría vacía queda como texto vacío", () => {
    expect(rowToSheetRow({ ...product, category: null }).category).toBe("");
  });
});

describe("problemText", () => {
  it.each([
    [{ field: "price", code: "invalid" }, "Precio"],
    [{ field: "name", code: "invalid" }, "Nombre"],
    [{ field: "category", code: "invalid" }, "Categoría"],
    [{ field: "photo", code: "invalid" }, "al menos una"],
    [{ field: "photo_count", code: "invalid" }, "máximo 6"],
    [{ field: "photo_format", code: "unreadable" }, "JPG"],
    [{ field: "sku", code: "duplicate_sku" }, "repetido"],
    [{ field: "sku", code: "invalid_sku" }, "SKU"],
    [{ field: "quantity", code: "bad_number" }, "S:3"],
    [{ field: "quantity", code: "missing_option" }, "faltan"],
    [{ field: "quantity", code: "unknown_option" }, "no está"],
    [{ field: "quantity", code: "repeated_option" }, "repetida"],
  ] as const)("%o dice algo útil", (problem, part) => {
    expect(problemText(problem)).toContain(part);
  });
});

describe("rowErrorText", () => {
  it("traduce los errores que solo ve la base", () => {
    expect(rowErrorText("invalid_row")).toContain("foto");
    expect(rowErrorText("duplicate_sku")).toContain("repetido");
    expect(rowErrorText("option_stock_mismatch")).toContain("tallas");
    expect(rowErrorText("otra_cosa")).toBe("otra_cosa");
  });
});

describe("summaryText", () => {
  const result = (c: ImportResult["counts"]): ImportResult => ({
    status: "ok",
    dry_run: false,
    counts: c,
    rows: [],
  });
  it("cuenta nuevos, cambiados y sin cambios", () => {
    expect(summaryText(result({ created: 3, updated: 2, unchanged: 45 }))).toBe(
      "3 nuevos, 2 cambiados, 45 sin cambios",
    );
  });
  it("usa el singular y calla los ceros", () => {
    expect(summaryText(result({ created: 1, updated: 1, unchanged: 0 }))).toBe(
      "1 nuevo, 1 cambiado",
    );
    expect(summaryText(result({ created: 0, updated: 0, unchanged: 5 }))).toBe(
      "5 sin cambios",
    );
  });
  it("sin nada dice «Sin cambios»", () => {
    expect(summaryText(result({ created: 0, updated: 0, unchanged: 0 }))).toBe(
      "Sin cambios",
    );
  });
});

describe("importErrorText", () => {
  it("nombra la fila cuando la API la dio", () => {
    expect(importErrorText("photo_path_invalid", 3)).toContain("fila 3");
    expect(importErrorText("invalid_product", 2)).toContain("fila 2");
  });
  it("explica el tope de fotos y el de filas", () => {
    expect(importErrorText("photo_quota_reached")).toContain("300");
    expect(importErrorText("too_many_rows")).toContain("200");
    expect(importErrorText("too_many_skus")).toContain("200");
  });
  it("un código que no conoce pasa por el texto general de la página", () => {
    expect(importErrorText("request_failed")).toContain("error inesperado");
  });
});
