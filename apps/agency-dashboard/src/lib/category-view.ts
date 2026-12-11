import {
  PRODUCT_LIMITS,
  tidyCategory,
  type ProductInput,
} from "@local-saas-engine/core/product-input";
import type { AdminProduct } from "./api";
import { bulkEdit, categoriesOf } from "./product-list";

const CATEGORY_PROBLEM = "Categoría: obligatoria, hasta 40 letras.";

/** Cada categoría con cuántos productos la usan, en orden alfabético. */
export function categoryCounts(
  list: AdminProduct[],
): { name: string; count: number }[] {
  return categoriesOf(list).map((name) => ({
    name,
    count: list.filter((p) => p.category === name).length,
  }));
}

/** Qué está mal con el nombre de una categoría; null si está bien. */
export function categoryProblem(text: string): string | null {
  const clean = text.trim();
  return clean === "" || clean.length > PRODUCT_LIMITS.categoryMax
    ? CATEGORY_PROBLEM
    : null;
}

/**
 * Filas para `importCatalog` con todos los productos de `from` pasados a `to`. Si `to` ya existe
 * (sin importar mayúsculas ni tildes) se usa esa; la propia `from` no cuenta, para poder cambiar
 * solo las mayúsculas.
 */
export function renameRows(
  list: AdminProduct[],
  from: string,
  to: string,
): ProductInput[] {
  const skus = list.filter((p) => p.category === from).map((p) => p.sku);
  if (skus.length === 0) return [];
  const others = categoriesOf(list).filter((c) => c !== from);
  return bulkEdit(list, skus, { category: tidyCategory(to, others) });
}
