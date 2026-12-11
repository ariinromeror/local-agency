/**
 * Reglas de un producto del catálogo del panel: las comparten `owner-api` (que las aplica al
 * recibir el cuerpo) y el CRM (B3). Sin dependencias de ninguna app.
 */

import { SIZE_CHOICES, sizesAreValid, sortSizes } from "./sizes.js";

export const PRODUCT_LIMITS = {
  nameMax: 120,
  categoryMax: 40,
  photosMax: 6,
  /** Cantidad máxima de una talla (la base pone el mismo tope). */
  optionStockMax: 1_000_000,
} as const;

/** Colores de un producto: hasta 10, cada uno de 1 a 20 letras. */
export const COLOR_LIMITS = { max: 10, nameMax: 20 } as const;

/** Clave de las opciones donde se guardan los colores; las tallas van en «Opciones». */
const COLORS_KEY = "Colores";
/** Separa color y talla en las claves de cantidad («Negro|S»). */
const VARIANT_SEP = "|";

export type ProductField =
  | "name"
  | "price"
  | "sale_price"
  | "low_stock"
  | "category"
  | "photo"
  | "photo_count"
  | "stock"
  | "option_stock"
  | "color"
  | "size";

/** Lo que el panel manda para crear o editar un producto. El negocio nunca viene de aquí. */
export type ProductInput = {
  /** Solo al crear; vacío significa «generarlo». Editar usa el SKU de la URL. */
  sku?: string;
  name: string;
  priceMinor: number;
  /** Precio de oferta: menor que `priceMinor`; null = sin oferta. */
  salePriceMinor: number | null;
  /** Warn the owner when the total stock falls below this; null = no alert. */
  lowStockAlert: number | null;
  category: string;
  description: string;
  options: Record<string, string[]>;
  /** En orden; la primera es la portada. De 1 a 6. */
  imageUrls: string[];
  /** Foto → color al que pertenece. Una foto que no aparece sirve para todos los colores. */
  imageColors: Record<string, string>;
  active: boolean;
  /** Ausente = dejar la cantidad como está; null = sin control; un número = fijarla. */
  stock?: number | null;
  /**
   * Cantidad por variante: claves = `variantKeys(options)` («S», «Negro» o «Negro|S»). Ausente = no tocarla; null = volver a
   * una sola cantidad (entonces `stock` es obligatorio). Con mapa, la base pone `stock` = suma.
   */
  optionStock?: Record<string, number> | null;
  /** El `updatedAt` que cargó el panel; se compara en la base al editar. Se guarda como texto. */
  expectedUpdatedAt: string | null;
};

export type ProductCheck =
  | { ok: true; value: ProductInput }
  | { ok: false; code: "invalid_body" }
  | { ok: false; code: "invalid_product"; field: ProductField };

/** `price_minor` y `stock` son `integer` en Postgres: un número mayor daría error de base. */
const INT4_MAX = 2_147_483_647;
const SKU_SHAPE = /^[A-Za-z0-9._-]{1,40}$/;

const INVALID_BODY = { ok: false, code: "invalid_body" } as const;

function invalidProduct(field: ProductField): ProductCheck {
  return { ok: false, code: "invalid_product", field };
}

/** True para un SKU que cabe en una URL y en una consulta sin escapar nada. */
export function isSkuShape(value: string): boolean {
  return SKU_SHAPE.test(value);
}

/** Espacios repetidos a uno y sin espacios en los bordes. */
function squash(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase();
}

/**
 * Limpia lo que el dueño escribió como categoría y, si ya existe una igual (sin importar
 * mayúsculas ni tildes), usa la que ya existe para no crear otro filtro en la tienda.
 */
export function tidyCategory(text: string, known: readonly string[]): string {
  const clean = squash(text);
  const key = fold(clean);
  return known.find((k) => fold(k) === key) ?? clean;
}

/**
 * «19.50», «19,5», «$ 3,50», «1.234,50» o «1,234.50» → centavos. Con coma y punto, el último es el
 * decimal y el otro separa miles; un solo tipo de separador repetido no es un precio.
 * Texto que no es un número → null.
 */
export function priceToMinor(text: string): number | null {
  const clean = text.replace(/[$\s]/g, "");
  if (!/^[\d.,]+$/.test(clean) || !/\d/.test(clean)) return null;
  const lastComma = clean.lastIndexOf(",");
  const lastDot = clean.lastIndexOf(".");
  let normal: string;
  if (lastComma >= 0 && lastDot >= 0) {
    const decimal = lastComma > lastDot ? "," : ".";
    const thousands = decimal === "," ? "." : ",";
    if (clean.split(decimal).length > 2) return null;
    normal = clean.split(thousands).join("").replace(decimal, ".");
  } else {
    const sep = lastComma >= 0 ? "," : ".";
    if (clean.split(sep).length > 2) return null;
    normal = clean.replace(sep, ".");
  }
  if (!/^\d+(\.\d+)?$/.test(normal)) return null;
  return Math.round(Number(normal) * 100);
}

/** La tienda muestra una sola lista de opciones; se guardan bajo «Opciones». */
export function optionsFromText(text: string): Record<string, string[]> {
  const values = text
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
  return values.length > 0 ? { Opciones: values } : {};
}

export function optionsToText(options: Record<string, string[]>): string {
  return Object.values(options).flat().join(", ");
}

export { SIZE_CHOICES };

/** Tallas de un producto viejo que no están en la lista fija («Única», «38»), en su orden. */
export function legacySizes(options: Record<string, string[]>): string[] {
  const fixed: readonly string[] = SIZE_CHOICES;
  return sizeValues(options).filter((v) => !fixed.includes(v));
}

/** Tallas marcadas → opciones en el orden de `sortSizes`; `{}` si no hay. */
export function sizesToOptions(sizes: string[]): Record<string, string[]> {
  const ordered = sortSizes(sizes);
  return ordered.length > 0 ? { Opciones: ordered } : {};
}

function parseOptions(raw: unknown): Record<string, string[]> | null {
  if (raw === undefined) return {};
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const out: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!Array.isArray(value) || value.some((v) => typeof v !== "string")) {
      return null;
    }
    const values = (value as string[]).map((v) => v.trim()).filter(Boolean);
    if (values.length > 0) out[key] = values;
  }
  return out;
}

/** Las tallas: los valores de las opciones que no son colores, en orden y sin repetir. */
function sizeValues(options: Record<string, string[]>): string[] {
  const { [COLORS_KEY]: _colors, ...sizes } = options;
  return optionValues(sizes);
}

/** «Negro|S»; sin color es la talla sola, sin talla es el color solo. */
export function variantKey(color: string | null, size: string | null): string {
  return [color, size].filter((v): v is string => v !== null).join(VARIANT_SEP);
}

/**
 * Las claves de `optionStock`: colores × tallas, en ese orden. Sin colores son las tallas de
 * siempre; sin tallas, los colores.
 */
export function variantKeys(options: Record<string, string[]>): string[] {
  const colors = options[COLORS_KEY] ?? [];
  const sizes = sizeValues(options);
  if (colors.length === 0) return sizes;
  if (sizes.length === 0) return colors;
  return colors.flatMap((c) => sizes.map((z) => variantKey(c, z)));
}

/** Los valores de todas las opciones, en orden y sin repetir. */
export function optionValues(options: Record<string, string[]>): string[] {
  const out: string[] = [];
  for (const values of Object.values(options)) {
    for (const v of values) if (!out.includes(v)) out.push(v);
  }
  return out;
}

function isAmount(v: unknown): v is number {
  return (
    typeof v === "number" &&
    Number.isInteger(v) &&
    v >= 0 &&
    v <= PRODUCT_LIMITS.optionStockMax
  );
}

/** El mapa por talla: null = no es un objeto; "bad" = no encaja con las opciones o una cantidad. */
function parseOptionStock(
  raw: unknown,
  options: Record<string, string[]>,
): Record<string, number> | "bad" | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const map = raw as Record<string, unknown>;
  const keys = Object.keys(map);
  const values = variantKeys(options);
  if (
    values.length === 0 ||
    keys.length !== values.length ||
    !values.every((v) => Object.hasOwn(map, v)) ||
    !keys.every((k) => isAmount(map[k]))
  ) {
    return "bad";
  }
  return Object.fromEntries(values.map((v) => [v, map[v] as number]));
}

export type OptionStockText =
  | { ok: true; kind: "none" }
  | { ok: true; kind: "total"; stock: number }
  | { ok: true; kind: "by_option"; optionStock: Record<string, number> }
  | {
      ok: false;
      reason:
        "bad_number" | "repeated_option" | "unknown_option" | "missing_option";
    };

/**
 * Lee la columna «cantidad» de la hoja de inventario (B3): vacío = sin control; un número solo =
 * cantidad total; «S:3, M:2, L:0» = por talla (sin importar mayúsculas; deben venir todas).
 */
export function parseOptionStockText(
  text: string,
  options: string[],
): OptionStockText {
  const clean = text.trim();
  if (clean === "") return { ok: true, kind: "none" };
  if (!clean.includes(":")) {
    if (!/^\d+$/.test(clean)) return { ok: false, reason: "bad_number" };
    return { ok: true, kind: "total", stock: Number(clean) };
  }
  const out: Record<string, number> = {};
  for (const part of clean.split(",")) {
    const [rawName = "", rawQty = "", ...rest] = part.split(":");
    const qty = rawQty.trim();
    if (rest.length > 0 || !/^\d+$/.test(qty)) {
      return { ok: false, reason: "bad_number" };
    }
    const amount = Number(qty);
    if (amount > PRODUCT_LIMITS.optionStockMax) {
      return { ok: false, reason: "bad_number" };
    }
    const name = options.find((o) => fold(o) === fold(squash(rawName)));
    if (name === undefined) return { ok: false, reason: "unknown_option" };
    if (Object.hasOwn(out, name)) {
      return { ok: false, reason: "repeated_option" };
    }
    out[name] = amount;
  }
  if (options.some((o) => !Object.hasOwn(out, o))) {
    return { ok: false, reason: "missing_option" };
  }
  return { ok: true, kind: "by_option", optionStock: out };
}

/** Colores válidos: ≤ 10, de 1 a 20 letras, sin «|», sin repetir (ignora mayúsculas y tildes). */
export function colorsAreValid(colors: readonly string[]): boolean {
  if (colors.length > COLOR_LIMITS.max) return false;
  const seen = new Set<string>();
  for (const c of colors) {
    if (c.length > COLOR_LIMITS.nameMax || c.includes(VARIANT_SEP)) {
      return false;
    }
    const key = fold(c);
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}

/** Foto → color: solo fotos de `imageUrls` y colores que existen. null = cuerpo inválido. */
function parseImageColors(
  raw: unknown,
  imageUrls: readonly string[],
  colors: readonly string[],
): Record<string, string> | null {
  if (raw === undefined) return {};
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const out: Record<string, string> = {};
  for (const [url, color] of Object.entries(raw)) {
    if (
      typeof color !== "string" ||
      !imageUrls.includes(url) ||
      !colors.includes(color)
    ) {
      return null;
    }
    out[url] = color;
  }
  return out;
}

/** Fotos en orden, sin vacías ni repetidas. null = el cuerpo no es una lista de textos. */
function parseImageUrls(body: Record<string, unknown>): string[] | null {
  const raw = body["imageUrls"];
  let list: unknown[];
  if (raw === undefined) {
    // Cuerpo viejo: una sola foto.
    const single = body["imageUrl"];
    list = typeof single === "string" ? [single] : [];
  } else if (Array.isArray(raw) && raw.every((v) => typeof v === "string")) {
    list = raw;
  } else {
    return null;
  }
  const out: string[] = [];
  for (const item of list as string[]) {
    const url = item.trim();
    if (url !== "" && !out.includes(url)) out.push(url);
  }
  return out;
}

/** Valida el cuerpo de POST /catalog y PUT /catalog/:sku. Las claves desconocidas se descartan. */
export function checkProductInput(raw: unknown): ProductCheck {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return INVALID_BODY;
  }
  const body = raw as Record<string, unknown>;

  const name = typeof body["name"] === "string" ? body["name"].trim() : "";
  if (name === "" || name.length > PRODUCT_LIMITS.nameMax) {
    return invalidProduct("name");
  }

  const price = body["priceMinor"];
  if (
    typeof price !== "number" ||
    !Number.isInteger(price) ||
    price <= 0 ||
    price > INT4_MAX
  ) {
    return invalidProduct("price");
  }

  const salePrice = body["salePriceMinor"] ?? null;
  if (
    salePrice !== null &&
    (typeof salePrice !== "number" ||
      !Number.isInteger(salePrice) ||
      salePrice <= 0 ||
      salePrice >= price)
  ) {
    return invalidProduct("sale_price");
  }

  const lowStock = body["lowStockAlert"] ?? null;
  if (
    lowStock !== null &&
    (typeof lowStock !== "number" ||
      !Number.isInteger(lowStock) ||
      lowStock < 1 ||
      lowStock > 1_000_000)
  ) {
    return invalidProduct("low_stock");
  }

  const category =
    typeof body["category"] === "string" ? squash(body["category"]) : "";
  if (category === "" || category.length > PRODUCT_LIMITS.categoryMax) {
    return invalidProduct("category");
  }

  const imageUrls = parseImageUrls(body);
  if (imageUrls === null) return INVALID_BODY;
  if (imageUrls.length === 0) return invalidProduct("photo");
  if (imageUrls.length > PRODUCT_LIMITS.photosMax) {
    return invalidProduct("photo_count");
  }

  const stock = body["stock"];
  if (
    stock !== undefined &&
    stock !== null &&
    (typeof stock !== "number" ||
      !Number.isInteger(stock) ||
      stock < 0 ||
      stock > INT4_MAX)
  ) {
    return invalidProduct("stock");
  }

  const description = body["description"] ?? "";
  if (typeof description !== "string") return INVALID_BODY;
  const active = body["active"] ?? true;
  if (typeof active !== "boolean") return INVALID_BODY;
  const options = parseOptions(body["options"]);
  if (options === null) return INVALID_BODY;
  const colors = options[COLORS_KEY] ?? [];
  if (!colorsAreValid(colors)) return invalidProduct("color");
  const sizes = sizeValues(options);
  if (sizes.some((v) => v.includes(VARIANT_SEP))) return INVALID_BODY;
  if (!sizesAreValid(sizes)) return invalidProduct("size");
  const imageColors = parseImageColors(body["imageColors"], imageUrls, colors);
  if (imageColors === null) return INVALID_BODY;

  const rawOptionStock = body["optionStock"];
  let optionStock: Record<string, number> | null | undefined;
  if (rawOptionStock === null) {
    if (stock === undefined) return invalidProduct("stock");
    optionStock = null;
  } else if (rawOptionStock !== undefined) {
    const parsed = parseOptionStock(rawOptionStock, options);
    if (parsed === null) return INVALID_BODY;
    if (parsed === "bad") return invalidProduct("option_stock");
    optionStock = parsed;
  }

  const sku = body["sku"];
  if (sku !== undefined && sku !== null && sku !== "") {
    if (typeof sku !== "string" || !SKU_SHAPE.test(sku)) return INVALID_BODY;
  }
  const expected = body["expectedUpdatedAt"] ?? null;
  if (
    expected !== null &&
    (typeof expected !== "string" || Number.isNaN(Date.parse(expected)))
  ) {
    return INVALID_BODY;
  }

  return {
    ok: true,
    value: {
      // En mayúsculas: el servicio de pedidos pasa el SKU pedido a mayúsculas antes de buscarlo.
      ...(typeof sku === "string" && sku !== ""
        ? { sku: sku.toUpperCase() }
        : {}),
      name,
      priceMinor: price,
      salePriceMinor: salePrice,
      lowStockAlert: lowStock,
      category,
      description: description.trim(),
      options,
      imageUrls,
      imageColors,
      active,
      ...(stock === undefined ? {} : { stock: stock as number | null }),
      ...(optionStock === undefined ? {} : { optionStock }),
      expectedUpdatedAt: expected as string | null,
    },
  };
}
