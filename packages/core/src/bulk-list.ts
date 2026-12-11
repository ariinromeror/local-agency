/**
 * Carga masiva: lee la lista que manda el cliente (celdas de un .csv, un .xlsx o lo pegado desde una
 * hoja) y la convierte en filas de producto. Lógica pura: no toca archivos, red ni pantalla.
 */

export type BulkRow = {
  /** Número de fila en la hoja (1 = encabezado). */
  line: number;
  sku: string;
  name: string;
  price: string;
  salePrice: string;
  category: string;
  colors: string[];
  sizes: string[];
  stock: string;
  description: string;
  photoNames: string[];
};

type Column =
  | "sku"
  | "name"
  | "price"
  | "salePrice"
  | "category"
  | "colors"
  | "sizes"
  | "stock"
  | "description"
  | "photos";

/** Encabezado ya normalizado (sin tildes, mayúsculas ni espacios) → columna. */
const HEADERS: Record<string, Column> = {
  sku: "sku",
  codigo: "sku",
  nombre: "name",
  producto: "name",
  precio: "price",
  oferta: "salePrice",
  preciooferta: "salePrice",
  categoria: "category",
  colores: "colors",
  color: "colors",
  tallas: "sizes",
  talla: "sizes",
  cantidad: "stock",
  stock: "stock",
  descripcion: "description",
  foto: "photos",
  fotos: "photos",
};

/** Sin tildes, en minúsculas y sin espacios: para comparar encabezados y nombres. */
export function foldKey(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, "");
}

function splitList(text: string): string[] {
  const out: string[] = [];
  for (const part of text.split(",")) {
    const v = part.trim();
    if (v !== "" && !out.includes(v)) out.push(v);
  }
  return out;
}

/** Tallas en mayúsculas y sin repetir; el orden estándar lo pone `sizesToOptions` al guardar. */
function sizesFrom(text: string): string[] {
  const list = splitList(text).map((s) => s.toLocaleUpperCase());
  return list.filter((s, i) => list.indexOf(s) === i);
}

export function readBulkList(cells: string[][]): {
  rows: BulkRow[];
  unknownColumns: string[];
} {
  const header = cells[0];
  if (header === undefined) return { rows: [], unknownColumns: [] };

  const columnOf = new Map<number, Column>();
  const taken = new Set<Column>();
  const unknownColumns: string[] = [];
  header.forEach((raw, index) => {
    const text = String(raw ?? "").trim();
    if (text === "") return;
    const column = HEADERS[foldKey(text)];
    if (column === undefined || taken.has(column)) {
      unknownColumns.push(text);
      return;
    }
    taken.add(column);
    columnOf.set(index, column);
  });

  const rows: BulkRow[] = [];
  cells.slice(1).forEach((cellRow, i) => {
    const values: Partial<Record<Column, string>> = {};
    let any = false;
    cellRow.forEach((raw, index) => {
      const text = String(raw ?? "").trim();
      if (text !== "") any = true;
      const column = columnOf.get(index);
      if (column !== undefined) values[column] = text;
    });
    if (!any) return;
    const get = (c: Column): string => values[c] ?? "";
    rows.push({
      line: i + 2,
      sku: get("sku"),
      name: get("name"),
      price: get("price"),
      salePrice: get("salePrice"),
      category: get("category"),
      colors: splitList(get("colors")),
      sizes: sizesFrom(get("sizes")),
      stock: get("stock"),
      description: get("description"),
      photoNames: splitList(get("photos")),
    });
  });
  return { rows, unknownColumns };
}
