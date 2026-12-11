import { sizesAreValid } from "./sizes.js";
import {
  PRODUCT_LIMITS,
  colorsAreValid,
  optionValues,
  sizesToOptions,
  priceToMinor,
  tidyCategory,
  variantKey,
  type ProductField,
} from "./product-input.js";

/** Lo que el dueño escribe en el editor de producto, tal cual (todo texto). */
export type FormValues = {
  name: string;
  price: string;
  /** Precio de oferta; vacío = sin oferta. */
  salePrice: string;
  /** «Avísame si quedan menos de»; vacío = sin aviso. */
  lowStockAlert: string;
  category: string;
  description: string;
  /** Tallas marcadas (incluidas las viejas de un producto existente). */
  sizes: string[];
  /** Colores del producto, en orden (hasta 10); vacío = sin colores. */
  colors: string[];
  /** En orden; la primera es la portada. */
  imageUrls: string[];
  /** Foto → color; una foto que no aparece sirve para todos los colores. */
  imageColors: Record<string, string>;
  stock: string;
  noStockControl: boolean;
  /** Lo escrito en cada casilla de la tablita; la clave es `variantKey` (talla, color o «color|talla»). */
  optionStock: Record<string, string>;
  active: boolean;
};

export type ProductBody = {
  name: string;
  priceMinor: number;
  salePriceMinor: number | null;
  lowStockAlert: number | null;
  category: string;
  description: string;
  options: Record<string, string[]>;
  imageUrls: string[];
  /** Siempre se manda: si faltara, la base borraría las fotos por color. */
  imageColors: Record<string, string>;
  active: boolean;
  stock?: number | null;
  optionStock?: Record<string, number> | null;
  expectedUpdatedAt: string | null;
};

function stockValue(values: FormValues): number | null | "invalid" {
  if (values.noStockControl) return null;
  if (!/^-?\d+$/.test(values.stock.trim())) return "invalid";
  const n = Number(values.stock.trim());
  return n < 0 ? "invalid" : n;
}

function lowStockValue(values: FormValues): number | null | "invalid" {
  const clean = values.lowStockAlert.trim();
  if (clean === "") return null;
  if (!/^\d+$/.test(clean)) return "invalid";
  const n = Number(clean);
  return n >= 1 && n <= 1_000_000 ? n : "invalid";
}

/** Las tallas marcadas en el orden que se guardan, o null si no hay ninguna. */
function activeSizes(values: FormValues): string[] | null {
  const sizes = optionValues(sizesToOptions(values.sizes));
  return sizes.length > 0 ? sizes : null;
}

function sizeAmount(text: string | undefined): number | null {
  const clean = (text ?? "").trim();
  if (!/^\d+$/.test(clean)) return null;
  const n = Number(clean);
  return n <= PRODUCT_LIMITS.optionStockMax ? n : null;
}

/**
 * La tablita de cantidades: una fila por color (una sola sin nombre si no hay colores) y una
 * columna por talla marcada (una sola sin nombre si no hay tallas).
 */
export function variantGrid(values: FormValues): {
  rows: (string | null)[];
  cols: (string | null)[];
} {
  const sizes = activeSizes(values);
  return {
    rows: values.colors.length > 0 ? values.colors : [null],
    cols: sizes ?? [null],
  };
}

/** Las claves de la tablita en su orden, o null si no hay colores ni tallas (una sola cantidad). */
export function activeVariants(values: FormValues): string[] | null {
  if (values.colors.length === 0 && activeSizes(values) === null) return null;
  const { rows, cols } = variantGrid(values);
  return rows.flatMap((row) => cols.map((col) => variantKey(row, col)));
}

/** Suma por fila y total de lo escrito (lo vacío o malo cuenta 0), para el «Total». */
export function gridTotals(values: FormValues): {
  byRow: number[];
  total: number;
} {
  const { rows, cols } = variantGrid(values);
  const byRow = rows.map((row) =>
    cols.reduce(
      (sum, col) =>
        sum + (sizeAmount(values.optionStock[variantKey(row, col)]) ?? 0),
      0,
    ),
  );
  return { byRow, total: byRow.reduce((sum, n) => sum + n, 0) };
}

/** Primer campo con problema, o null si todo está bien. */
export function validateForm(values: FormValues): ProductField | null {
  if (values.name.trim() === "") return "name";
  const price = priceToMinor(values.price);
  if (price === null || price <= 0) return "price";
  if (values.salePrice.trim() !== "") {
    const sale = priceToMinor(values.salePrice);
    if (sale === null || sale <= 0 || sale >= price) return "sale_price";
  }
  if (lowStockValue(values) === "invalid") return "low_stock";
  const category = values.category.replace(/\s+/g, " ").trim();
  if (category === "" || category.length > PRODUCT_LIMITS.categoryMax) {
    return "category";
  }
  if (values.imageUrls.length === 0) return "photo";
  if (values.imageUrls.length > PRODUCT_LIMITS.photosMax) return "photo_count";
  if (!colorsAreValid(values.colors)) return "color";
  if (!sizesAreValid(values.sizes)) return "size";
  const variants = activeVariants(values);
  if (variants) {
    if (variants.some((key) => sizeAmount(values.optionStock[key]) === null)) {
      return "option_stock";
    }
  } else if (stockValue(values) === "invalid") {
    return "stock";
  }
  return null;
}

/**
 * Cuerpo de POST /catalog o PUT /catalog/:sku. `stock` solo va si el dueño lo cambió:
 * si no, la API deja la cantidad como está (evita pisar ventas hechas mientras editaba).
 * Llamar solo tras `validateForm`.
 */
export function buildProductBody(
  values: FormValues,
  /**
   * `optionStockChanged`: el dueño activó o apagó la casilla por talla, cambió las opciones o una
   * cantidad. Si no, el mapa no se manda (no pisa lo que bajó una venta mientras editaba).
   */
  opts: { stockChanged: boolean; optionStockChanged?: boolean },
  expectedUpdatedAt: string | null,
  /** Categorías que el negocio ya usa: la escrita se une a la que ya existe. */
  knownCategories: readonly string[] = [],
): ProductBody {
  const lowStock = lowStockValue(values);
  const body: ProductBody = {
    name: values.name.trim(),
    priceMinor: priceToMinor(values.price) ?? 0,
    salePriceMinor:
      values.salePrice.trim() === "" ? null : priceToMinor(values.salePrice),
    lowStockAlert: lowStock === "invalid" ? null : lowStock,
    category: tidyCategory(values.category, knownCategories),
    description: values.description.trim(),
    options: {
      ...sizesToOptions(values.sizes),
      ...(values.colors.length > 0 ? { Colores: values.colors } : {}),
    },
    imageUrls: values.imageUrls,
    // Solo fotos que siguen en la lista y colores que siguen existiendo.
    imageColors: Object.fromEntries(
      Object.entries(values.imageColors).filter(
        ([url, color]) =>
          values.imageUrls.includes(url) && values.colors.includes(color),
      ),
    ),
    active: values.active,
    expectedUpdatedAt,
  };
  const variants = activeVariants(values);
  if (variants) {
    if (opts.optionStockChanged) {
      body.optionStock = Object.fromEntries(
        variants.map((key) => [key, sizeAmount(values.optionStock[key]) ?? 0]),
      );
    }
    return body;
  }
  if (opts.optionStockChanged) body.optionStock = null;
  if (opts.stockChanged || opts.optionStockChanged) {
    const stock = stockValue(values);
    body.stock = stock === "invalid" ? null : stock;
  }
  return body;
}
