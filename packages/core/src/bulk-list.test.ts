import { describe, expect, it } from "vitest";
import { readBulkList } from "./bulk-list.js";

describe("readBulkList", () => {
  it("reconoce los encabezados sin importar mayúsculas, tildes ni espacios", () => {
    const { rows, unknownColumns } = readBulkList([
      [
        "Código",
        "Nombre ",
        "PRECIO",
        "Categoría",
        "Colores",
        "Tallas",
        "Stock",
        "Foto",
        "Proveedor",
      ],
      [
        "JEAN-001",
        "Jean recto",
        "35,50",
        "Pantalones",
        "Negro, Azul",
        "s, m ,xl",
        "12",
        "a.jpg",
        "X",
      ],
    ]);
    expect(unknownColumns).toEqual(["Proveedor"]);
    expect(rows).toEqual([
      {
        line: 2,
        sku: "JEAN-001",
        name: "Jean recto",
        price: "35,50",
        salePrice: "",
        category: "Pantalones",
        colors: ["Negro", "Azul"],
        sizes: ["S", "M", "XL"],
        stock: "12",
        description: "",
        photoNames: ["a.jpg"],
      },
    ]);
  });

  it("acepta los otros nombres de columna", () => {
    const { rows, unknownColumns } = readBulkList([
      [
        "sku",
        "producto",
        "precio",
        "precio oferta",
        "color",
        "talla",
        "cantidad",
        "descripción",
        "fotos",
      ],
      ["A-1", "Blusa", "10", "8", "Rojo", "M", "3", "Linda", "x.jpg, y.png"],
    ]);
    expect(unknownColumns).toEqual([]);
    expect(rows[0]).toMatchObject({
      name: "Blusa",
      salePrice: "8",
      colors: ["Rojo"],
      sizes: ["M"],
      stock: "3",
      description: "Linda",
      photoNames: ["x.jpg", "y.png"],
    });
  });

  it("salta filas vacías y numera según la hoja (1 = encabezado)", () => {
    const { rows } = readBulkList([
      ["sku", "nombre", "precio"],
      ["", "", ""],
      ["A-1", "Uno", "5"],
      [],
      ["A-2", "Dos", "6"],
    ]);
    expect(rows.map((r) => r.line)).toEqual([3, 5]);
  });

  it("deja las tallas que no son estándar tal cual, en mayúsculas", () => {
    const { rows } = readBulkList([
      ["sku", "nombre", "precio", "tallas"],
      ["A-1", "Uno", "5", "única, 38"],
    ]);
    expect(rows[0]?.sizes).toEqual(["ÚNICA", "38"]);
  });

  it("devuelve vacío si no hay encabezado", () => {
    expect(readBulkList([])).toEqual({ rows: [], unknownColumns: [] });
  });
});
