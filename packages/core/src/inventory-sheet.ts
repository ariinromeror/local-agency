/**
 * Motor de la hoja de inventario del CRM (B3): lee lo que se pega (Excel, Google Sheets,
 * LibreOffice, Notas), revisa cada fila con las reglas de `product-input` y la une con lo que el
 * negocio ya tiene. Sin dependencias de navegador ni de ninguna app.
 */

import {
  checkProductInput,
  isSkuShape,
  optionValues,
  optionsFromText,
  parseOptionStockText,
  priceToMinor,
  tidyCategory,
  type ProductInput,
} from "./product-input.js";

/** Las columnas que se pegan, en orden. Las fotos no se pegan: se agregan por fila. */
export const INVENTORY_COLUMNS = [
  "sku",
  "name",
  "price",
  "category",
  "options",
  "quantity",
  "description",
] as const;

/** Tope de filas por llamada de importación (la base pone el mismo). */
const IMPORT_BATCH_SIZE = 200;

/** Una fila de la hoja, tal como la ve quien la escribe (todo texto, salvo las fotos). */
export type SheetRow = {
  sku: string;
  name: string;
  price: string;
  category: string;
  options: string;
  quantity: string;
  description: string;
  imageUrls: string[];
};

type RowField =
  | "sku"
  | "name"
  | "price"
  | "category"
  | "photo"
  | "photo_count"
  | "quantity"
  | "photo_format";

export type RowProblem = { field: RowField; code: string };

export type RowReview =
  { ok: true; input: ProductInput } | { ok: false; problems: RowProblem[] };

/** Lo que el motor necesita saber de lo que el negocio ya tiene. */
export type ExistingProduct = {
  sku: string;
  category: string | null;
  imageUrls: string[];
};

function fold(text: string): string {
  return text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase().trim();
}

/**
 * Separa lo pegado en filas y celdas (tabulador entre celdas, salto de línea entre filas). Una
 * celda entre comillas dobles puede llevar saltos, tabuladores y `""` dentro. Se ignoran las
 * líneas vacías y la fila de cabecera («SKU, Nombre…»).
 */
export function parsePasted(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let atStart = true;

  const endCell = () => {
    row.push(cell);
    cell = "";
    atStart = true;
  };
  const endRow = () => {
    endCell();
    rows.push(row);
    row = [];
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text.charAt(i);
    if (quoted) {
      if (ch === '"') {
        if (text.charAt(i + 1) === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"' && atStart) {
      quoted = true;
      atStart = false;
    } else if (ch === "\t") {
      endCell();
    } else if (ch === "\n") {
      endRow();
    } else if (ch === "\r") {
      // el \n que sigue cierra la fila
    } else {
      cell += ch;
      atStart = false;
    }
  }
  if (cell !== "" || row.length > 0) endRow();

  const filled = rows.filter((r) => r.some((c) => c.trim() !== ""));
  const first = filled[0];
  if (
    first &&
    fold(first[0] ?? "") === "sku" &&
    fold(first[1] ?? "").startsWith("nombre")
  ) {
    filled.shift();
  }
  return filled;
}

/** Celdas → filas de la hoja: completa con vacíos lo que falta y descarta lo que sobra. */
export function pastedToRows(cells: string[][]): SheetRow[] {
  return cells.map((c) => {
    const at = (i: number) => (c[i] ?? "").trim();
    return {
      sku: at(0),
      name: at(1),
      price: at(2),
      category: at(3),
      options: at(4),
      quantity: at(5),
      description: at(6),
      imageUrls: [],
    };
  });
}

function fieldOf(field: string): RowField {
  switch (field) {
    case "stock":
    case "option_stock":
      return "quantity";
    case "name":
    case "price":
    case "category":
    case "photo":
    case "photo_count":
      return field;
    default:
      return "name";
  }
}

/**
 * Revisa todas las filas: cada una da el producto listo para enviar o la lista de problemas por
 * columna. Una fila mala no impide revisar las demás.
 */
export function reviewRows(
  rows: SheetRow[],
  existing: ExistingProduct[],
): RowReview[] {
  const known: string[] = existing.flatMap((e) =>
    e.category ? [e.category] : [],
  );
  const bySku = new Map(existing.map((e) => [e.sku.toUpperCase(), e]));
  const seen = new Set<string>();

  return rows.map((r) => {
    const problems: RowProblem[] = [];

    const sku = r.sku.trim().toUpperCase();
    if (sku !== "") {
      if (!isSkuShape(sku))
        problems.push({ field: "sku", code: "invalid_sku" });
      else if (seen.has(sku)) {
        problems.push({ field: "sku", code: "duplicate_sku" });
      }
      seen.add(sku);
    }

    const category = tidyCategory(r.category, known);
    if (category !== "") known.push(category);

    const options = optionsFromText(r.options);
    const quantity = parseOptionStockText(r.quantity, optionValues(options));
    let stockPart: Partial<ProductInput> = {};
    if (!quantity.ok) {
      problems.push({ field: "quantity", code: quantity.reason });
    } else if (quantity.kind === "none") {
      stockPart = { stock: null, optionStock: null };
    } else if (quantity.kind === "total") {
      stockPart = { stock: quantity.stock, optionStock: null };
    } else {
      stockPart = { optionStock: quantity.optionStock };
    }

    const imageUrls =
      r.imageUrls.length > 0 ? r.imageUrls : (bySku.get(sku)?.imageUrls ?? []);

    const checked = checkProductInput({
      ...(sku !== "" && isSkuShape(sku) ? { sku } : {}),
      name: r.name,
      priceMinor: priceToMinor(r.price) ?? 0,
      category,
      description: r.description,
      options,
      imageUrls,
      ...stockPart,
    });
    if (!checked.ok) {
      problems.push({
        field:
          checked.code === "invalid_product" ? fieldOf(checked.field) : "name",
        code: checked.code === "invalid_product" ? "invalid" : checked.code,
      });
    }

    if (problems.length > 0 || !checked.ok) return { ok: false, problems };
    return { ok: true, input: checked.value };
  });
}

/** Parte una lista en tandas (por defecto del tope de la base). */
export function chunk<T>(items: T[], size: number = IMPORT_BATCH_SIZE): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size)
    out.push(items.slice(i, i + size));
  return out;
}
