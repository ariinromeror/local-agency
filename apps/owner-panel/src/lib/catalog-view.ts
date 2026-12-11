/** Textos y búsqueda de la pantalla Catálogo (funciones puras, sin DOM). */

import { CATEGORY_SUGGESTIONS } from "@local-saas-engine/core/categories";
import {
  COLOR_LIMITS,
  PRODUCT_LIMITS,
  optionValues,
  variantKeys,
  type ProductField,
} from "@local-saas-engine/core/product-input";

const PRODUCT_ERRORS: Record<ProductField, string> = {
  name: "Escribe el nombre del producto.",
  price: "El precio debe ser mayor que 0.",
  sale_price: "El precio de oferta debe ser menor que el precio normal.",
  low_stock: "El aviso debe ser un número entero desde 1.",
  category: `Escribe una categoría (hasta ${PRODUCT_LIMITS.categoryMax} letras).`,
  photo: "Sube al menos una foto antes de guardar el producto.",
  photo_count: `Un producto lleva hasta ${PRODUCT_LIMITS.photosMax} fotos.`,
  stock: "La cantidad no puede ser negativa.",
  option_stock: "Escribe cuántas hay en cada cuadro (0 si no tienes).",
  color: `Los colores: hasta ${COLOR_LIMITS.max}, de 1 a ${COLOR_LIMITS.nameMax} letras y sin repetir.`,
  size: "Las tallas: hasta 20, de 1 a 12 letras y sin repetir.",
};

export function productErrorText(field: ProductField): string {
  return PRODUCT_ERRORS[field];
}

/** `stock` null = el dueño no lleva cuenta; con `optionStock`, el detalle por talla. */
export function stockText(p: {
  stock: number | null;
  optionStock: Record<string, number> | null;
  options: Record<string, string[]>;
}): string {
  if (p.stock === null) return "Sin control de cantidad";
  if (p.stock === 0) return "Agotado";
  if (!p.optionStock) return `Quedan ${p.stock}`;
  const map = p.optionStock;
  if ((p.options["Colores"] ?? []).length > 0) {
    // Con colores el detalle sería una lista larga: solo cuántas quedan y qué se agotó («Negro M»).
    const soldOutVariants = variantKeys(p.options).filter(
      (key) => map[key] === 0,
    );
    return `Quedan ${p.stock}${
      soldOutVariants.length
        ? ` · Agotados: ${soldOutVariants.map((k) => k.replace("|", " ")).join(", ")}`
        : ""
    }`;
  }
  // En el orden de las opciones (el mapa de la base viene en otro orden).
  const sizes = optionValues(p.options).filter((s) => s in map);
  for (const s of Object.keys(map)) if (!sizes.includes(s)) sizes.push(s);
  const detail = sizes.map((s) => `${s} ${map[s]}`).join(" · ");
  const soldOut = sizes.filter((s) => map[s] === 0);
  return `Quedan ${p.stock} (${detail})${soldOut.length ? ` · Agotadas: ${soldOut.join(", ")}` : ""}`;
}

export function photoErrorText(reason: "too_large" | "unreadable"): string {
  return reason === "too_large"
    ? "La foto es muy pesada. Prueba con otra o con menos resolución."
    : "No pudimos leer esa foto. Prueba con otra.";
}

export function photosSkippedText(skipped: number): string {
  return `Solo caben ${PRODUCT_LIMITS.photosMax} fotos por producto: ${skipped} no se ${skipped === 1 ? "agregó" : "agregaron"}.`;
}

export function photoQuotaText(): string {
  return "Tu tienda llegó al tope de 300 fotos. Borra fotos de productos que ya no vendes o escríbele a la agencia.";
}

function fold(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

/** Busca en nombre y código, sin distinguir mayúsculas ni acentos. Sin texto: todo. */
export function searchProducts<T extends { sku: string; name: string }>(
  products: T[],
  query: string,
): T[] {
  const q = fold(query);
  if (q === "") return products;
  return products.filter(
    (p) => fold(p.name).includes(q) || fold(p.sku).includes(q),
  );
}

/** Categorías para el campo de texto: las del negocio primero, luego las sugeridas, sin repetir. */
export function categorySuggestions(
  products: { category: string | null }[],
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const name of [
    ...products.map((p) => p.category ?? ""),
    ...CATEGORY_SUGGESTIONS,
  ]) {
    const key = fold(name);
    if (key === "" || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

/** Cuántos productos se muestran de una vez en la lista del Catálogo. */
export const CATALOG_PAGE = 20;

/** Los primeros `shown` de la lista y cuántos quedan por mostrar. */
export function pageSlice<T>(
  list: T[],
  shown: number,
): { items: T[]; rest: number } {
  const items = list.slice(0, shown);
  return { items, rest: list.length - items.length };
}

/** Hay cuenta, hay umbral y lo que queda es menos que el umbral. */
export function isLowStock(p: {
  stock: number | null;
  lowStockAlert: number | null;
}): boolean {
  return (
    p.stock !== null && p.lowStockAlert !== null && p.stock < p.lowStockAlert
  );
}

/** Nombres de los productos activos con poco stock, en el orden de la lista. */
export function lowStockNames(
  products: {
    name: string;
    active: boolean;
    stock: number | null;
    lowStockAlert: number | null;
  }[],
): string[] {
  return products.filter((p) => p.active && isLowStock(p)).map((p) => p.name);
}

/** «Te quedan pocas: Jean, Blusa lino, Falda y 2 más» (hasta 3 nombres). */
export function lowStockText(names: string[]): string {
  const shown = names.slice(0, 3).join(", ");
  const rest = names.length - 3;
  return `Te quedan pocas: ${shown}${rest > 0 ? ` y ${rest} más` : ""}`;
}
