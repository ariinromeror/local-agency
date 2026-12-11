/**
 * Browser cart: localStorage holds only sku, qty, options (no PII, no prices).
 */

import {
  buildWhatsAppLink,
  calculateTotal,
  cartItemSchema,
  cartItemsSchema,
  composeBuyerPhone,
  formatOrderPayload,
  generateOrderCode,
  generateOrderMessage,
  maskPhoneDigits,
  validateBuyerName,
  validateOrderFulfillment,
  type CartItem,
  type OrderChannel,
  type OrderFulfillmentMethod,
  type OrderSignature,
} from "@local-saas-engine/core/order";

export type { CartItem, OrderChannel, OrderFulfillmentMethod };
export {
  buildWhatsAppLink,
  composeBuyerPhone,
  formatOrderPayload,
  validateBuyerName,
  validateOrderFulfillment,
};

const CART_STORAGE_KEY = "lse.cart.v1" as const;

/**
 * ISO 4217 code of the business, from the build variable PUBLIC_STORE_CURRENCY (the same setting
 * the order Worker reads as STORE_CURRENCY, T20). Anything that is not 3 letters falls back to USD.
 */
export function resolveStoreCurrency(raw: string | undefined | null): string {
  const value = (raw ?? "").trim().toUpperCase();
  return /^[A-Z]{3}$/.test(value) ? value : "USD";
}

export const STORE_CURRENCY = resolveStoreCurrency(
  import.meta.env?.PUBLIC_STORE_CURRENCY,
);

export type CatalogPriceLookup = ReadonlyMap<string, number>;

export function loadCart(): CartItem[] {
  if (typeof localStorage === "undefined") {
    return [];
  }
  try {
    const raw = localStorage.getItem(CART_STORAGE_KEY);
    if (!raw) {
      return [];
    }
    const parsed: unknown = JSON.parse(raw);
    const result = cartItemsSchema.safeParse(parsed);
    return result.success ? result.data : [];
  } catch {
    return [];
  }
}

/** Evento de window que avisa a la cabecera (y a quien escuche) de que el carrito cambió. */
export const CART_CHANGED_EVENT = "cart:changed" as const;

function notifyCartChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(CART_CHANGED_EVENT));
}

/** Número de unidades en el carrito (suma de cantidades). */
export function cartCount(items: CartItem[]): number {
  return items.reduce((sum, item) => sum + item.qty, 0);
}

function saveCart(items: CartItem[]): void {
  const valid = cartItemsSchema.parse(items);
  localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(valid));
  notifyCartChanged();
}

function cartItemKey(item: CartItem): string {
  const opt = item.options
    ? Object.entries(item.options)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k}=${v}`)
        .join("&")
    : "";
  return `${item.sku}::${opt}`;
}

/** Cómo se lee la opción en el carrito: «Negro · M» con color; las de siempre, sus valores. */
export function cartOptionsLabel(options?: Record<string, string>): string {
  if (!options) return "";
  if ("color" in options || "talla" in options) {
    return [options.color, options.talla].filter(Boolean).join(" · ");
  }
  return Object.values(options).join(", ");
}

export function addToCart(
  sku: string,
  qty: number,
  options?: Record<string, string>,
): CartItem[] {
  const incoming = cartItemSchema.parse({ sku, qty, options });
  const current = loadCart();
  const key = cartItemKey(incoming);
  let found = false;
  const next = current.map((item) => {
    if (cartItemKey(item) === key) {
      found = true;
      return { ...item, qty: item.qty + incoming.qty };
    }
    return item;
  });
  if (!found) {
    next.push(incoming);
  }
  saveCart(next);
  return next;
}

export function removeFromCart(
  sku: string,
  options?: Record<string, string>,
): CartItem[] {
  const probe = cartItemSchema.parse({ sku, qty: 1, options });
  const key = cartItemKey(probe);
  const next = loadCart().filter((item) => cartItemKey(item) !== key);
  saveCart(next);
  return next;
}

export function updateCartQty(
  sku: string,
  qty: number,
  options?: Record<string, string>,
): CartItem[] {
  if (qty < 1) {
    return removeFromCart(sku, options);
  }
  const probe = cartItemSchema.parse({ sku, qty, options });
  const key = cartItemKey(probe);
  const next = loadCart().map((item) =>
    cartItemKey(item) === key ? { ...item, qty } : item,
  );
  saveCart(next);
  return next;
}

export function clearCart(): void {
  localStorage.removeItem(CART_STORAGE_KEY);
  notifyCartChanged();
}

/**
 * Orientative total in minor units using catalog prices (not stored in cart).
 * Returns null if empty or any SKU lacks a price.
 */
function calculateCartTotalMinor(
  items: CartItem[],
  priceMajorBySku: CatalogPriceLookup,
): number | null {
  if (items.length === 0) {
    return null;
  }
  const lines = [];
  for (const item of items) {
    const major = priceMajorBySku.get(item.sku);
    if (major == null || !Number.isFinite(major)) {
      return null;
    }
    lines.push({
      qty: item.qty,
      unitPriceMinor: Math.round(major * 100),
    });
  }
  return calculateTotal(lines);
}

export function buildOrderPreview(
  items: CartItem[],
  priceMajorBySku: CatalogPriceLookup,
): {
  code: string;
  message: string;
  totalMinor: number;
  signature: OrderSignature | null;
} | null {
  const totalMinor = calculateCartTotalMinor(items, priceMajorBySku);
  if (totalMinor == null) {
    return null;
  }
  const code = generateOrderCode();
  const message = generateOrderMessage(
    items,
    code,
    totalMinor / 100,
    STORE_CURRENCY,
  );
  return {
    code,
    message,
    totalMinor,
    /** HMAC is added in 4T (Worker/n8n), never in the web bundle. */
    signature: null,
  };
}

/** DEV-only: log payload with buyer phone masked. */
export function logOrderPayloadDev(
  payloadJson: string,
  buyerPhoneDigits?: string,
): void {
  if (!import.meta.env.DEV) {
    return;
  }
  try {
    const parsed = JSON.parse(payloadJson) as Record<string, unknown>;
    if (buyerPhoneDigits) {
      parsed.phone = maskPhoneDigits(buyerPhoneDigits);
    }
    console.info("[checkout:dev]", parsed);
  } catch {
    console.info("[checkout:dev]", payloadJson);
  }
}
