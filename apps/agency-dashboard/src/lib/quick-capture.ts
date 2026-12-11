import type {
  FormValues,
  ProductBody,
} from "@local-saas-engine/core/product-form";
import {
  optionValues,
  type ProductInput,
} from "@local-saas-engine/core/product-input";
import type { AdminProduct } from "./api";
import { priceToText } from "./inventory-view";

/** Producto nuevo en blanco: activo y con control de cantidad. */
export function emptyForm(): FormValues {
  return {
    name: "",
    price: "",
    salePrice: "",
    lowStockAlert: "",
    category: "",
    description: "",
    sizes: [],
    colors: [],
    imageUrls: [],
    imageColors: {},
    stock: "",
    noStockControl: false,
    optionStock: {},
    active: true,
  };
}

/** El siguiente producto de la tanda: todo vacío menos la categoría, el precio y las tallas (sin cantidades). */
export function nextBlank(prev: FormValues): FormValues {
  return {
    ...emptyForm(),
    category: prev.category,
    price: prev.price,
    sizes: [...prev.sizes],
  };
}

/** Una variante del producto: todo igual menos las fotos (cada color tiene las suyas). */
export function duplicateOf(values: FormValues): FormValues {
  return {
    ...values,
    sizes: [...values.sizes],
    colors: [...values.colors],
    optionStock: { ...values.optionStock },
    imageUrls: [],
    imageColors: {},
  };
}

export function draftKey(tenantId: string): string {
  return `crm-borrador:${tenantId}`;
}

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const TEXT_FIELDS = [
  "name",
  "price",
  "salePrice",
  "lowStockAlert",
  "category",
  "description",
  "stock",
] as const;

function isTextList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === "string");
}

function isTextMap(value: unknown): value is Record<string, string> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((v) => typeof v === "string")
  );
}

/** Devuelve el formulario si el texto tiene exactamente la forma esperada; si no, null. */
function parseDraft(text: string): FormValues | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const r = raw as Record<string, unknown>;
  for (const field of TEXT_FIELDS) {
    if (typeof r[field] !== "string") return null;
  }
  if (
    !isTextList(r.sizes) ||
    !isTextList(r.colors) ||
    !isTextList(r.imageUrls) ||
    !isTextMap(r.imageColors) ||
    !isTextMap(r.optionStock) ||
    typeof r.noStockControl !== "boolean" ||
    typeof r.active !== "boolean"
  ) {
    return null;
  }
  return {
    name: r.name as string,
    price: r.price as string,
    salePrice: r.salePrice as string,
    lowStockAlert: r.lowStockAlert as string,
    category: r.category as string,
    description: r.description as string,
    sizes: r.sizes,
    colors: r.colors,
    imageUrls: r.imageUrls,
    imageColors: r.imageColors,
    stock: r.stock as string,
    noStockControl: r.noStockControl,
    optionStock: r.optionStock,
    active: r.active,
  };
}

export function saveDraft(
  storage: DraftStorage,
  tenantId: string,
  values: FormValues,
): void {
  storage.setItem(draftKey(tenantId), JSON.stringify(values));
}

export function loadDraft(
  storage: DraftStorage,
  tenantId: string,
): FormValues | null {
  const text = storage.getItem(draftKey(tenantId));
  return text === null ? null : parseDraft(text);
}

export function clearDraft(storage: DraftStorage, tenantId: string): void {
  storage.removeItem(draftKey(tenantId));
}

/** La fila que se manda a importar. Sin SKU escrito no va `sku`: la base lo genera. */
export function toImportRow(body: ProductBody, sku: string): ProductInput {
  const clean = sku.trim();
  return clean === "" ? { ...body } : { ...body, sku: clean };
}

/** Un producto del negocio como lo escribiría la persona en el formulario (para editarlo). */
export function productToForm(p: AdminProduct): FormValues {
  const { Colores: colors = [], ...sizeOptions } = p.options;
  return {
    name: p.name,
    price: priceToText(p.priceMinor),
    salePrice: p.salePriceMinor === null ? "" : priceToText(p.salePriceMinor),
    lowStockAlert: p.lowStockAlert === null ? "" : String(p.lowStockAlert),
    category: p.category ?? "",
    description: p.description,
    sizes: optionValues(sizeOptions),
    colors: [...colors],
    imageUrls: [...p.imageUrls],
    imageColors: { ...p.imageColors },
    stock: p.stock === null ? "" : String(p.stock),
    noStockControl: p.stock === null && p.optionStock === null,
    optionStock: Object.fromEntries(
      Object.entries(p.optionStock ?? {}).map(([k, n]) => [k, String(n)]),
    ),
    active: p.active,
  };
}
