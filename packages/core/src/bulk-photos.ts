/**
 * Carga masiva: empareja los archivos de fotos con las filas de la lista y revisa todo antes de
 * guardar. Lógica pura; usa un índice por SKU para que 500 filas y 1400 fotos sean instantáneas.
 */
import { foldKey, type BulkRow } from "./bulk-list.js";
import {
  PRODUCT_LIMITS,
  checkProductInput,
  priceToMinor,
  sizesToOptions,
  type ProductField,
} from "./product-input.js";

export type PhotoMatch = {
  byLine: Map<number, { file: string; color: string | null }[]>;
  orphanFiles: string[];
  linesWithoutPhoto: number[];
  tooMany: number[];
};

export type BulkIssue = {
  line: number | null;
  kind:
    | "no_photo"
    | "orphan_photo"
    | "duplicate_sku"
    | "row_error"
    | "too_many_photos"
    | "exists";
  detail: string;
};

const EXTENSION = /\.(jpe?g|png|webp|heic)$/i;

/** Nombre sin extensión válida y sin tildes ni mayúsculas. null = no es una foto. */
function photoBase(file: string): string | null {
  if (!EXTENSION.test(file)) return null;
  return foldKey(file.replace(EXTENSION, ""));
}

/** Nombre de la columna «foto»: la extensión es opcional. */
function wantedBase(name: string): string {
  return foldKey(name.replace(EXTENSION, ""));
}

type Found = {
  file: string;
  color: string | null;
  /** Para ordenar: 0 = solo el SKU, 1 = número, 2 = color; luego el desempate. */
  rank: number;
  tie: number;
};

function pushPhoto(
  list: Map<number, Found[]>,
  line: number,
  found: Found,
): void {
  const current = list.get(line);
  if (current === undefined) list.set(line, [found]);
  else current.push(found);
}

export function matchPhotos(
  rows: readonly BulkRow[],
  fileNames: readonly string[],
): PhotoMatch {
  const used = new Set<string>();
  const found = new Map<number, Found[]>();
  const tooMany: number[] = [];

  const filesByBase = new Map<string, string[]>();
  for (const file of fileNames) {
    const base = photoBase(file);
    if (base === null) continue;
    const list = filesByBase.get(base);
    if (list === undefined) filesByBase.set(base, [file]);
    else list.push(file);
  }

  // Regla 1: la columna «foto» de la fila manda, en el orden en que la escribieron.
  for (const row of rows) {
    row.photoNames.forEach((name, order) => {
      const candidates = filesByBase.get(wantedBase(name)) ?? [];
      const file = candidates.find((f) => !used.has(f));
      if (file === undefined) return;
      used.add(file);
      pushPhoto(found, row.line, { file, color: null, rank: 0, tie: order });
    });
  }

  // Regla 2: filas sin columna «foto» → SKU, SKU-n, SKU-color o SKU_….
  const rowBySku = new Map<string, BulkRow>();
  for (const row of rows) {
    const key = foldKey(row.sku);
    if (key !== "" && row.photoNames.length === 0 && !rowBySku.has(key)) {
      rowBySku.set(key, row);
    }
  }
  for (const file of fileNames) {
    if (used.has(file)) continue;
    const base = photoBase(file);
    if (base === null) continue;
    const whole = rowBySku.get(base);
    if (whole !== undefined) {
      used.add(file);
      pushPhoto(found, whole.line, { file, color: null, rank: 0, tie: 0 });
      continue;
    }
    for (let i = base.length - 1; i > 0; i--) {
      const ch = base[i - 1];
      if (ch !== "-" && ch !== "_") continue;
      const row = rowBySku.get(base.slice(0, i - 1));
      if (row === undefined) continue;
      const suffix = base.slice(i);
      if (/^\d+$/.test(suffix)) {
        used.add(file);
        pushPhoto(found, row.line, {
          file,
          color: null,
          rank: 1,
          tie: Number(suffix),
        });
        break;
      }
      const colorIndex = row.colors.findIndex((c) => foldKey(c) === suffix);
      if (colorIndex >= 0) {
        used.add(file);
        pushPhoto(found, row.line, {
          file,
          color: row.colors[colorIndex] ?? null,
          rank: 2,
          tie: colorIndex,
        });
        break;
      }
    }
  }

  const byLine: PhotoMatch["byLine"] = new Map();
  const maxPhotos = PRODUCT_LIMITS.photosMax;
  for (const row of rows) {
    const list = found.get(row.line);
    if (list === undefined) continue;
    if (row.photoNames.length === 0) {
      list.sort(
        (a, b) =>
          a.rank - b.rank || a.tie - b.tie || a.file.localeCompare(b.file),
      );
    }
    if (list.length > maxPhotos) tooMany.push(row.line);
    byLine.set(
      row.line,
      list.slice(0, maxPhotos).map(({ file, color }) => ({ file, color })),
    );
  }

  return {
    byLine,
    orphanFiles: fileNames.filter((f) => !used.has(f)),
    linesWithoutPhoto: rows
      .filter((r) => !byLine.has(r.line))
      .map((r) => r.line),
    tooMany,
  };
}

const FIELD_TEXT: Record<ProductField, string> = {
  name: "falta el nombre o es muy largo",
  price: "el precio no es válido",
  sale_price: "la oferta debe ser menor que el precio",
  low_stock: "el aviso de poco stock no es válido",
  category: "falta la categoría o es muy larga",
  photo: "falta la foto",
  photo_count: "tiene más de 6 fotos",
  stock: "la cantidad no es válida",
  option_stock: "la cantidad por talla no es válida",
  color: "los colores no son válidos (máximo 10, de 1 a 20 letras)",
  size: "las tallas no son válidas (máximo 20, de 1 a 12 letras, sin repetir)",
};

/** El problema de una fila según las reglas del producto, o null si está bien. */
function rowProblem(row: BulkRow): string | null {
  const priceMinor = priceToMinor(row.price);
  const salePrice = row.salePrice === "" ? null : priceToMinor(row.salePrice);
  const sale = row.salePrice === "" ? null : (salePrice ?? 0);
  const options = {
    ...(row.colors.length > 0 ? { Colores: row.colors } : {}),
    ...sizesToOptions(row.sizes),
  };
  const check = checkProductInput({
    ...(row.sku !== "" ? { sku: row.sku } : {}),
    name: row.name,
    priceMinor: priceMinor ?? 0,
    salePriceMinor: sale,
    category: row.category,
    description: row.description,
    options,
    imageUrls: ["pendiente"],
    ...(row.stock !== "" ? { stock: Number(row.stock) } : {}),
  });
  if (check.ok) return null;
  if (check.code === "invalid_body") return "alguna celda no es válida";
  return FIELD_TEXT[check.field];
}

/** Todo lo que conviene mostrar al dueño antes de guardar. `exists` es aviso, no error. */
export function reviewBulk(
  rows: readonly BulkRow[],
  match: PhotoMatch,
  existingSkus: readonly string[],
): BulkIssue[] {
  const issues: BulkIssue[] = [];
  const existing = new Set(existingSkus.map((s) => s.trim().toUpperCase()));
  const seen = new Set<string>();
  for (const row of rows) {
    const key = row.sku.trim().toUpperCase();
    if (key !== "") {
      if (seen.has(key)) {
        issues.push({
          line: row.line,
          kind: "duplicate_sku",
          detail: `El SKU ${row.sku} ya está en otra fila de la lista`,
        });
      } else if (existing.has(key)) {
        issues.push({
          line: row.line,
          kind: "exists",
          detail: `El SKU ${row.sku} ya existe: se va a actualizar`,
        });
      }
      seen.add(key);
    }
    const problem = rowProblem(row);
    if (problem !== null) {
      issues.push({ line: row.line, kind: "row_error", detail: problem });
    }
  }
  for (const line of match.linesWithoutPhoto) {
    issues.push({ line, kind: "no_photo", detail: "No tiene foto" });
  }
  for (const line of match.tooMany) {
    issues.push({
      line,
      kind: "too_many_photos",
      detail: `Tiene más de ${PRODUCT_LIMITS.photosMax} fotos: se usan las primeras`,
    });
  }
  for (const file of match.orphanFiles) {
    issues.push({
      line: null,
      kind: "orphan_photo",
      detail: `La foto ${file} no es de ningún producto`,
    });
  }
  return issues;
}
