/**
 * Storefront catalog for the static build.
 * Source of truth at build time: the database via `scripts/fetch-catalog.mjs`.
 * Runtime reads the last written `catalog.snapshot.json` (never secrets).
 * The preview build (STORE_PREVIEW=1) uses the sample store `preview-catalog.json` instead.
 * Only build-time (frontmatter) code imports this module, so neither file reaches the browser.
 */

import { PRICE_LOCALE } from "../lib/price-locale";
import snapshot from "./catalog.snapshot.json";
import preview from "./preview-catalog.json";
import { isPreviewBuild } from "./preview-build";

export type StoreProduct = {
  sku: string;
  nombre: string;
  descripcion: string;
  precio: number;
  /** Precio de oferta (negocios del panel); si existe, es el que se cobra. */
  precioOferta?: number;
  moneda: "USD";
  categoria: string;
  opciones: string[];
  imagenSrc: string;
  /** Todas las fotos en orden (negocios del panel). */
  imagenes?: string[];
  /** Tallas agotadas (negocios del panel con cantidad por talla). */
  opcionesAgotadas?: string[];
  /** Colores (negocios del panel con colores); sin ellos, `opciones` es la lista de siempre. */
  colores?: string[];
  /** Tallas sin los colores. */
  tallas?: string[];
  /** Fotos de cada color; las que no están sirven para todos. */
  fotosPorColor?: Record<string, string[]>;
  imagenAlt: string;
};

type StoreHoursRow = {
  day: string;
  hours: string;
};

export type StoreInfo = {
  name: string;
  tagline: string;
  hours: StoreHoursRow[];
  addressLine: string;
  /** Public Maps/Waze URL from Config — never a secret. */
  mapsUrl?: string;
  /** From Config closed_today — blocks new orders in UI when true. */
  closedToday?: boolean;
  /** From Config whatsapp — business WhatsApp digits, no "+". Not a secret. */
  whatsapp?: string;
  /** From Config texto_pago — short payment instructions shown at checkout. */
  textoPago?: string;
  /** Portada propia de la dueña (URL https); si falta, se usa la del tema. */
  coverPhoto?: string;
};

type CatalogSnapshot = {
  fetchedAt: string;
  source: string;
  store: StoreInfo;
  products: StoreProduct[];
};

const data = (isPreviewBuild() ? preview : snapshot) as CatalogSnapshot;

export const STORE: StoreInfo = data.store;
export const STORE_PRODUCTS: StoreProduct[] = data.products;

/** Lo que se cobra: la oferta si hay, si no el precio normal. */
export function unitPrice(p: Pick<StoreProduct, "precio" | "precioOferta">) {
  return p.precioOferta ?? p.precio;
}

export function formatPrice(
  amount: number,
  currency: StoreProduct["moneda"] = "USD",
): string {
  return new Intl.NumberFormat(PRICE_LOCALE, {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
  }).format(amount);
}

export function listCategories(products: StoreProduct[]): string[] {
  return [...new Set(products.map((p) => p.categoria))].sort((a, b) =>
    a.localeCompare(b, "es"),
  );
}
