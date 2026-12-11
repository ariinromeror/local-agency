import type { ProductInput } from "@local-saas-engine/core/product-input";
import type { AdminProduct } from "./api";

export const PAGE_SIZE = 20;

/** Most products the API deletes in one request. */
const DELETE_BATCH = 200;
/** From this many products (or when everything is chosen) borrar asks for the word. */
const DELETE_WORD_FROM = 20;

export type ListQuery = {
  text: string;
  /** Categoría exacta; null = todas. */
  category: string | null;
  soldOut: boolean;
  hidden: boolean;
};

/** Minúsculas y sin tildes, para buscar sin pensar en cómo se escribió. */
function plain(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/** Agotado: sin cantidad, o todas las variantes en 0. Sin control de cantidad no cuenta. */
export function isSoldOut(p: AdminProduct): boolean {
  if (p.optionStock !== null) {
    const amounts = Object.values(p.optionStock);
    return amounts.length > 0 && amounts.every((n) => n === 0);
  }
  return p.stock === 0;
}

export function filterProducts(
  list: AdminProduct[],
  q: ListQuery,
): AdminProduct[] {
  const text = plain(q.text.trim());
  return list.filter((p) => {
    if (text !== "" && !plain(`${p.name} ${p.sku}`).includes(text)) {
      return false;
    }
    if (q.category !== null && p.category !== q.category) return false;
    if (q.soldOut && !isSoldOut(p)) return false;
    if (q.hidden && p.active) return false;
    return true;
  });
}

/** Lo que se ve tras pulsar «Ver más» `n` veces: las primeras `n` páginas de 20. */
export function page<T>(list: T[], n: number): T[] {
  return list.slice(0, Math.max(0, n) * PAGE_SIZE);
}

/** Categorías que usan los productos, sin repetir y en orden alfabético. */
export function categoriesOf(list: AdminProduct[]): string[] {
  const set = new Set<string>();
  for (const p of list) if (p.category) set.add(p.category);
  return [...set].sort((a, b) => a.localeCompare(b, "es"));
}

export type BulkChange = {
  active?: boolean;
  category?: string;
  priceMinor?: number;
};

/** Con el precio nuevo, ¿la oferta que tenía deja de ser menor que el precio? */
function offerFalls(p: AdminProduct, priceMinor: number | undefined): boolean {
  return (
    priceMinor !== undefined &&
    p.salePriceMinor !== null &&
    p.salePriceMinor >= priceMinor
  );
}

/** SKU de los productos que perderían su oferta con este precio nuevo (para avisar antes de guardar). */
export function droppedOffers(
  list: AdminProduct[],
  skus: string[],
  priceMinor: number,
): string[] {
  const chosen = new Set(skus);
  return list
    .filter((p) => chosen.has(p.sku) && offerFalls(p, priceMinor))
    .map((p) => p.sku);
}

/**
 * Filas listas para `importCatalog` con el cambio aplicado a los productos elegidos. No manda
 * cantidades (la base deja las que hay). Si el precio nuevo no queda por encima de la oferta, la
 * oferta se quita: la base rechazaría la fila entera.
 */
export function bulkEdit(
  list: AdminProduct[],
  skus: string[],
  change: BulkChange,
): ProductInput[] {
  const chosen = new Set(skus);
  return list
    .filter((p) => chosen.has(p.sku))
    .map((p) => ({
      sku: p.sku,
      name: p.name,
      priceMinor: change.priceMinor ?? p.priceMinor,
      salePriceMinor: offerFalls(p, change.priceMinor)
        ? null
        : p.salePriceMinor,
      lowStockAlert: p.lowStockAlert,
      category: change.category ?? p.category ?? "",
      description: p.description,
      options: p.options,
      imageUrls: p.imageUrls,
      imageColors: p.imageColors,
      active: change.active ?? p.active,
      expectedUpdatedAt: p.updatedAt,
    }));
}

const productsText = (n: number) => (n === 1 ? "1 producto" : `${n} productos`);

export function deleteSummaryText(n: number): string {
  return `Vas a borrar ${productsText(n)} y sus fotos. No se puede deshacer.`;
}

export function deleteNeedsWord(n: number, total: number): boolean {
  return n >= DELETE_WORD_FROM || n === total;
}

export function deleteResultText(r: {
  deleted: number;
  archived: number;
}): string {
  if (r.archived === 0) return `Borrados ${r.deleted}.`;
  if (r.deleted === 0) {
    return `Nada se borró: ${r.archived} se ocultaron porque ya tienen pedidos.`;
  }
  return `Borrados ${r.deleted}. ${r.archived} se ocultaron en vez de borrarse porque ya tienen pedidos.`;
}

export function chunkSkus(skus: string[]): string[][] {
  const batches: string[][] = [];
  for (let i = 0; i < skus.length; i += DELETE_BATCH) {
    batches.push(skus.slice(i, i + DELETE_BATCH));
  }
  return batches;
}
