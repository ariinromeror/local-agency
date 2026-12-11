/**
 * Carga masiva: la cola que sube fotos y guarda productos por lotes y se puede reanudar si se corta
 * (pestaña cerrada, red caída, tope de fotos). Lógica pura: el estado se serializa a texto y la
 * pantalla lo guarda donde quiera. Todas las funciones devuelven un estado nuevo, sin mutar.
 */

import type { BulkRow } from "./bulk-list.js";
import type { PhotoMatch } from "./bulk-photos.js";
import {
  priceToMinor,
  sizesToOptions,
  type ProductInput,
} from "./product-input.js";

export type BulkState = {
  tenantId: string;
  listHash: string;
  /** `nombre|tamaño` → URL pública de la foto ya subida. */
  photos: Record<string, string>;
  savedLines: number[];
  failed: Record<number, string>;
  stoppedBy: "photo_quota_reached" | null;
};

export type BulkFile = { name: string; size: number };

/** El RPC acepta 200 filas; con 50 la barra avanza y un corte pierde poco. */
const BATCH_SIZE = 50;

export function newBulkState(tenantId: string, listHash: string): BulkState {
  return {
    tenantId,
    listHash,
    photos: {},
    savedLines: [],
    failed: {},
    stoppedBy: null,
  };
}

export function photoKey(name: string, size: number): string {
  return `${name}|${size}`;
}

/** Fotos que aún no se han subido. Con el tope alcanzado no queda nada por subir. */
export function pendingUploads(
  state: BulkState,
  files: readonly BulkFile[],
): BulkFile[] {
  if (state.stoppedBy !== null) return [];
  return files.filter((f) => !(photoKey(f.name, f.size) in state.photos));
}

export function applyUpload(
  state: BulkState,
  key: string,
  url: string,
): BulkState {
  return { ...state, photos: { ...state.photos, [key]: url } };
}

export function applyQuotaStop(state: BulkState): BulkState {
  return { ...state, stoppedBy: "photo_quota_reached" };
}

function sizeOf(files: readonly BulkFile[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const f of files) out.set(f.name, f.size);
  return out;
}

/**
 * Siguiente lote: filas sin guardar cuyas fotos ya están todas subidas, en el orden de la lista.
 * `files` da el tamaño de cada archivo (parte de la clave de la foto subida).
 */
export function nextRowBatch(
  state: BulkState,
  rows: readonly BulkRow[],
  match: PhotoMatch,
  files: readonly BulkFile[],
  size: number = BATCH_SIZE,
): BulkRow[] {
  if (state.stoppedBy !== null) return [];
  const saved = new Set(state.savedLines);
  const sizes = sizeOf(files);
  const out: BulkRow[] = [];
  for (const row of rows) {
    if (out.length >= size) break;
    if (saved.has(row.line)) continue;
    const photos = match.byLine.get(row.line) ?? [];
    const ready = photos.every((p) => {
      const bytes = sizes.get(p.file);
      return bytes !== undefined && photoKey(p.file, bytes) in state.photos;
    });
    if (ready) out.push(row);
  }
  return out;
}

const SAVED = new Set(["created", "updated", "unchanged"]);

/** `row` del RPC es la posición (desde 1) dentro del lote enviado. */
export function applyRowResults(
  state: BulkState,
  results: readonly { row: number; status: string; error?: string }[],
  batch: readonly BulkRow[],
): BulkState {
  const saved = new Set(state.savedLines);
  const failed = { ...state.failed };
  for (const result of results) {
    const line = batch[result.row - 1]?.line;
    if (line === undefined) continue;
    if (SAVED.has(result.status)) {
      saved.add(line);
      delete failed[line];
    } else {
      saved.delete(line);
      failed[line] = result.error ?? result.status;
    }
  }
  return {
    ...state,
    savedLines: [...saved].sort((a, b) => a - b),
    failed,
  };
}

export function progress(
  state: BulkState,
  rows: readonly BulkRow[],
  files: readonly BulkFile[],
): {
  photosDone: number;
  photosTotal: number;
  rowsDone: number;
  rowsTotal: number;
} {
  return {
    photosDone: files.filter((f) => photoKey(f.name, f.size) in state.photos)
      .length,
    photosTotal: files.length,
    rowsDone: state.savedLines.length,
    rowsTotal: rows.length,
  };
}

/** La fila de la lista → cuerpo de producto. `imageColors`: URL de foto → color. */
export function toProductInput(
  row: BulkRow,
  photoUrls: string[],
  imageColors: Record<string, string>,
): ProductInput {
  const options = {
    ...(row.colors.length > 0 ? { Colores: row.colors } : {}),
    ...sizesToOptions(row.sizes),
  };
  const price = priceToMinor(row.price);
  const sale = row.salePrice === "" ? null : priceToMinor(row.salePrice);
  const stock = row.stock.trim() === "" ? null : Number(row.stock);
  return {
    ...(row.sku !== "" ? { sku: row.sku } : {}),
    name: row.name,
    priceMinor: price ?? 0,
    salePriceMinor: sale,
    lowStockAlert: null,
    category: row.category,
    description: row.description,
    options,
    imageUrls: photoUrls,
    imageColors,
    active: true,
    stock,
    expectedUpdatedAt: null,
  };
}

export function serializeState(state: BulkState): string {
  return JSON.stringify(state);
}

function isNumberArray(v: unknown): v is number[] {
  return Array.isArray(v) && v.every((n) => Number.isInteger(n));
}

function isStringRecord(v: unknown): v is Record<string, string> {
  return (
    v !== null &&
    typeof v === "object" &&
    !Array.isArray(v) &&
    Object.values(v).every((x) => typeof x === "string")
  );
}

export function parseState(text: string): BulkState | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const o = raw as Record<string, unknown>;
  const stopped = o["stoppedBy"];
  if (
    typeof o["tenantId"] !== "string" ||
    typeof o["listHash"] !== "string" ||
    !isStringRecord(o["photos"]) ||
    !isNumberArray(o["savedLines"]) ||
    !isStringRecord(o["failed"]) ||
    (stopped !== null && stopped !== "photo_quota_reached")
  ) {
    return null;
  }
  const failed: Record<number, string> = {};
  for (const [k, v] of Object.entries(o["failed"])) failed[Number(k)] = v;
  return {
    tenantId: o["tenantId"],
    listHash: o["listHash"],
    photos: o["photos"],
    savedLines: o["savedLines"],
    failed,
    stoppedBy: stopped,
  };
}
