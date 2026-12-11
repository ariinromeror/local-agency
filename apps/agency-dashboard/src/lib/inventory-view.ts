import {
  optionValues,
  optionsToText,
} from "@local-saas-engine/core/product-input";
import type {
  RowProblem,
  SheetRow,
} from "@local-saas-engine/core/inventory-sheet";
import type { AdminProduct, ImportResult } from "./api";
import { errorAmigable } from "./ui";

/** 350 → «3,50» (como se escribe en la hoja). */
export function priceToText(minor: number): string {
  const units = Math.floor(minor / 100);
  const cents = String(minor % 100).padStart(2, "0");
  return `${units},${cents}`;
}

/** Un producto del negocio como fila de la hoja. */
export function rowToSheetRow(p: AdminProduct): SheetRow {
  let quantity = "";
  if (p.optionStock !== null) {
    const map = p.optionStock;
    quantity = optionValues(p.options)
      .filter((v) => Object.hasOwn(map, v))
      .map((v) => `${v}:${map[v]}`)
      .join(", ");
  } else if (p.stock !== null) {
    quantity = String(p.stock);
  }
  return {
    sku: p.sku,
    name: p.name,
    price: priceToText(p.priceMinor),
    category: p.category ?? "",
    options: optionsToText(p.options),
    quantity,
    description: p.description,
    imageUrls: [...p.imageUrls],
  };
}

const QUANTITY_TEXT = new Map<string, string>([
  ["bad_number", "Cantidad: un número, o por talla así: S:3, M:2"],
  ["unknown_option", "Cantidad: esa talla no está en las opciones"],
  ["repeated_option", "Cantidad: hay una talla repetida"],
  [
    "missing_option",
    "Cantidad: faltan tallas (pon todas, por ejemplo S:3, M:2, L:0)",
  ],
]);

/** El aviso de un problema de una fila, corto y en español. */
export function problemText(p: RowProblem): string {
  switch (p.field) {
    case "price":
      return "Precio: escribe un número mayor que 0, por ejemplo 3,50";
    case "name":
      return "Nombre: obligatorio, hasta 120 letras";
    case "category":
      return "Categoría: obligatoria, hasta 40 letras";
    case "photo":
      return "Foto: agrega al menos una";
    case "photo_count":
      return "Fotos: máximo 6 por producto";
    case "photo_format":
      return "Foto: no se pudo leer; pídela en JPG";
    case "sku":
      return p.code === "duplicate_sku"
        ? "SKU repetido en la hoja"
        : "SKU: solo letras, números, punto, guion y guion bajo";
    case "quantity":
      return QUANTITY_TEXT.get(p.code) ?? "Cantidad: no es válida";
  }
}

/** Errores por fila que solo ve la base (dentro de «Revisar»). */
export function rowErrorText(code: string): string {
  switch (code) {
    case "invalid_row":
      return "Revisa esta fila: nombre, precio, categoría y al menos una foto";
    case "duplicate_sku":
      return "SKU repetido en la hoja";
    case "option_stock_mismatch":
      return "Cantidad: las tallas no coinciden con las opciones";
    default:
      return code;
  }
}

/** «3 nuevos, 2 cambiados, 45 sin cambios». */
export function summaryText(r: ImportResult): string {
  const { created, updated, unchanged } = r.counts;
  const parts: string[] = [];
  if (created > 0)
    parts.push(`${created} ${created === 1 ? "nuevo" : "nuevos"}`);
  if (updated > 0) {
    parts.push(`${updated} ${updated === 1 ? "cambiado" : "cambiados"}`);
  }
  if (unchanged > 0) parts.push(`${unchanged} sin cambios`);
  return parts.length > 0 ? parts.join(", ") : "Sin cambios";
}

/** El texto de un error de la API al revisar o guardar. */
export function importErrorText(code: string, row?: number): string {
  const where = row === undefined ? "" : ` (fila ${row})`;
  switch (code) {
    case "photo_quota_reached":
      return "Este negocio llegó al tope de 300 fotos. Quita fotos que no uses.";
    case "photo_path_invalid":
      return `Una foto${where} no es de este negocio. Vuelve a subirla.`;
    case "photo_too_large":
      return "Esa foto sigue pesando demasiado. Prueba con otra.";
    case "too_many_rows":
      return "Son demasiadas filas de una vez (máximo 200).";
    case "too_many_skus":
      return "Son demasiados productos de una vez (máximo 200).";
    case "tenant_not_found":
      return "Este negocio ya no existe.";
    case "invalid_product":
    case "invalid_body":
      return `Hay un dato que no vale${where}. Revisa esa fila.`;
    default:
      return errorAmigable(new Error(code));
  }
}
