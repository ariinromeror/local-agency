import { describe, expect, it } from "vitest";
import {
  chunk,
  parsePasted,
  pastedToRows,
  reviewRows,
  type SheetRow,
} from "./inventory-sheet.js";

const PHOTO =
  "https://proj.supabase.co/storage/v1/object/public/catalog-photos/t1/a.jpg";

function row(over: Partial<SheetRow> = {}): SheetRow {
  return {
    sku: "",
    name: "Camisa",
    price: "3,50",
    category: "Ropa",
    options: "",
    quantity: "",
    description: "",
    imageUrls: [PHOTO],
    ...over,
  };
}

function problems(r: ReturnType<typeof reviewRows>[number]) {
  return r.ok ? [] : r.problems;
}

describe("parsePasted", () => {
  it("lee tabuladores y saltos de línea", () => {
    expect(parsePasted("A\tB\n1\t2")).toEqual([
      ["A", "B"],
      ["1", "2"],
    ]);
  });
  it("lee saltos de Windows", () => {
    expect(parsePasted("A\tB\r\n1\t2\r\n")).toEqual([
      ["A", "B"],
      ["1", "2"],
    ]);
  });
  it("respeta la celda entre comillas con salto y tabulador dentro", () => {
    expect(parsePasted('"a\nb\tc"\td')).toEqual([["a\nb\tc", "d"]]);
  });
  it("lee comillas dobles escapadas dentro de una celda", () => {
    expect(parsePasted('"Camisa ""XL"""\t5')).toEqual([['Camisa "XL"', "5"]]);
  });
  it("ignora líneas vacías al final y la cabecera", () => {
    expect(
      parsePasted("SKU\tNombre\tPrecio\n\nROPA-001\tCamisa\t3,50\n\n"),
    ).toEqual([["ROPA-001", "Camisa", "3,50"]]);
  });
  it("devuelve vacío si no hay nada", () => {
    expect(parsePasted("  \n\n")).toEqual([]);
  });
});

describe("pastedToRows", () => {
  it("rellena las columnas que faltan", () => {
    expect(pastedToRows([["", "Gorra"]])).toEqual([
      row({
        name: "Gorra",
        price: "",
        category: "",
        imageUrls: [],
      }),
    ]);
  });
  it("descarta las celdas de más y recorta espacios", () => {
    const [r] = pastedToRows([
      [" A-1 ", " Camisa ", "3", "Ropa", "S, M", "5", "d", "sobra"],
    ]);
    expect(r).toEqual({
      sku: "A-1",
      name: "Camisa",
      price: "3",
      category: "Ropa",
      options: "S, M",
      quantity: "5",
      description: "d",
      imageUrls: [],
    });
  });
});

describe("reviewRows: precio", () => {
  it.each([
    ["3,50", 350],
    ["1.234,50", 123450],
    ["$ 3,50", 350],
  ])("%s vale %i", (price, minor) => {
    const [r] = reviewRows([row({ price })], []);
    expect(r?.ok && r.input.priceMinor).toBe(minor);
  });
  it.each(["abc", "0", "-2", ""])("«%s» marca la columna precio", (price) => {
    const [r] = reviewRows([row({ price })], []);
    expect(problems(r!)).toEqual([{ field: "price", code: "invalid" }]);
  });
});

describe("reviewRows: nombre, categoría y fotos", () => {
  it("categoría vacía marca category", () => {
    const [r] = reviewRows([row({ category: " " })], []);
    expect(problems(r!)).toEqual([{ field: "category", code: "invalid" }]);
  });
  it("nombre de 121 letras marca name", () => {
    const [r] = reviewRows([row({ name: "a".repeat(121) })], []);
    expect(problems(r!)).toEqual([{ field: "name", code: "invalid" }]);
  });
  it("sin fotos y sin SKU existente marca photo", () => {
    const [r] = reviewRows([row({ imageUrls: [] })], []);
    expect(problems(r!)).toEqual([{ field: "photo", code: "invalid" }]);
  });
  it("siete fotos marca photo_count", () => {
    const [r] = reviewRows(
      [row({ imageUrls: Array.from({ length: 7 }, (_, i) => `${PHOTO}${i}`) })],
      [],
    );
    expect(problems(r!)).toEqual([{ field: "photo_count", code: "invalid" }]);
  });
  it("usa la categoría que ya existe sin importar mayúsculas ni tildes", () => {
    const [r] = reviewRows(
      [row({ category: "ropa" })],
      [{ sku: "X-1", category: "Ropa", imageUrls: [PHOTO] }],
    );
    expect(r?.ok && r.input.category).toBe("Ropa");
  });
  it("une «ropa» y «Ropa» escritas en la misma hoja", () => {
    const out = reviewRows(
      [row({ category: "Ropa" }), row({ category: "ropa" })],
      [],
    );
    expect(out.map((r) => r.ok && r.input.category)).toEqual(["Ropa", "Ropa"]);
  });
});

describe("reviewRows: SKU", () => {
  it("marca la segunda fila con el SKU repetido", () => {
    const out = reviewRows(
      [row({ sku: "ROPA-001" }), row({ sku: "ropa-001" })],
      [],
    );
    expect(out[0]?.ok).toBe(true);
    expect(problems(out[1]!)).toEqual([
      { field: "sku", code: "duplicate_sku" },
    ]);
  });
  it("guarda el SKU en mayúsculas", () => {
    const [r] = reviewRows([row({ sku: "ropa-9" })], []);
    expect(r?.ok && r.input.sku).toBe("ROPA-9");
  });
  it("un SKU con caracteres raros marca invalid_sku", () => {
    const [r] = reviewRows([row({ sku: "a b/c" })], []);
    expect(problems(r!)).toEqual([{ field: "sku", code: "invalid_sku" }]);
  });
  it("sin SKU deja el campo fuera (SKU automático)", () => {
    const [r] = reviewRows([row()], []);
    expect(r?.ok && r.input.sku).toBeUndefined();
  });
  it("un SKU existente sin fotos en la fila usa las del producto", () => {
    const [r] = reviewRows(
      [row({ sku: "ropa-001", imageUrls: [] })],
      [{ sku: "ROPA-001", category: "Ropa", imageUrls: [PHOTO] }],
    );
    expect(r?.ok && r.input.imageUrls).toEqual([PHOTO]);
  });
});

describe("reviewRows: cantidad", () => {
  it("vacía = sin control", () => {
    const [r] = reviewRows([row({ quantity: "" })], []);
    expect(r?.ok && r.input.stock).toBeNull();
    expect(r?.ok && r.input.optionStock).toBeNull();
  });
  it("un número es la cantidad total", () => {
    const [r] = reviewRows([row({ quantity: "5" })], []);
    expect(r?.ok && r.input.stock).toBe(5);
    expect(r?.ok && r.input.optionStock).toBeNull();
  });
  it("S:3, M:2, L:0 con opciones S, M, L es por talla", () => {
    const [r] = reviewRows(
      [row({ options: "S, M, L", quantity: "S:3, M:2, L:0" })],
      [],
    );
    expect(r?.ok && r.input.optionStock).toEqual({ S: 3, M: 2, L: 0 });
  });
  it("faltan tallas → quantity missing_option", () => {
    const [r] = reviewRows([row({ options: "S, M, L", quantity: "S:3" })], []);
    expect(problems(r!)).toEqual([
      { field: "quantity", code: "missing_option" },
    ]);
  });
  it("texto que no es número → quantity bad_number", () => {
    const [r] = reviewRows([row({ quantity: "abc" })], []);
    expect(problems(r!)).toEqual([{ field: "quantity", code: "bad_number" }]);
  });
});

describe("reviewRows: varias filas", () => {
  it("una fila inválida no impide revisar las demás", () => {
    const out = reviewRows([row({ price: "abc" }), row()], []);
    expect(out.map((r) => r.ok)).toEqual([false, true]);
  });
  it("junta varios problemas de una misma fila", () => {
    const [r] = reviewRows(
      [row({ sku: "a b", quantity: "x", price: "0" })],
      [],
    );
    expect(
      problems(r!)
        .map((p) => p.field)
        .sort(),
    ).toEqual(["price", "quantity", "sku"]);
  });
});

describe("chunk", () => {
  it("parte 450 filas en 200, 200 y 50", () => {
    const parts = chunk(Array.from({ length: 450 }, (_, i) => i));
    expect(parts.map((p) => p.length)).toEqual([200, 200, 50]);
  });
  it("una lista vacía no da tandas", () => {
    expect(chunk([])).toEqual([]);
  });
});
