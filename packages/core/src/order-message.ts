/**
 * Cart/order message contracts and builders (WhatsApp / Telegram payloads). Split from order.ts (audit AR-07).
 */

import { z } from "zod";
import { colorSizeLabel } from "./buyer-message.js";
import { validatePhoneNumber } from "./phone.js";
import { SKU_PATTERN } from "./sku.js";

/** « (Negro · M)» con color y talla; si no, « (clave: valor, …)» como siempre; vacío sin opciones. */
function optionsSuffix(options: Record<string, string> | undefined): string {
  const label = colorSizeLabel(options);
  if (label) return ` (${label})`;
  return options && Object.keys(options).length > 0
    ? ` (${Object.entries(options)
        .map(([k, v]) => `${k}: ${v}`)
        .join(", ")})`
    : "";
}

export const cartItemSchema = z.object({
  sku: z
    .string()
    .trim()
    .toUpperCase()
    .regex(SKU_PATTERN, "sku must match catalog SKU pattern"),
  qty: z.number().int().min(1, "qty must be ≥ 1"),
  options: z.record(z.string(), z.string()).optional(),
});

export type CartItem = z.infer<typeof cartItemSchema>;

export const cartItemsSchema = z.array(cartItemSchema);

/** Line used only for orientative / test totals (not stored in localStorage). */
const pricedLineSchema = z.object({
  qty: z.number().int().min(1),
  unitPriceMinor: z.number().int().nonnegative(),
});

export type PricedLine = z.infer<typeof pricedLineSchema>;

const orderMessageSchema = z.object({
  code: z
    .string()
    .regex(/^PED-[A-Z0-9]{8}$/, "code must be PED- + 8 alphanumeric chars"),
  items: cartItemsSchema.min(1),
  /** Orientative subtotal in minor units; server recalculates later. */
  subtotal: z.number().int().nonnegative(),
  timestamp: z.number().int().positive(),
});

export const orderSignatureSchema = z.object({
  signature: z.string().min(1),
  timestamp: z.number().int().positive(),
});

export type OrderSignature = z.infer<typeof orderSignatureSchema>;

/**
 * Sum of qty × unitPriceMinor. Returns null when there are no lines.
 */
export function calculateTotal(
  lines: ReadonlyArray<PricedLine>,
): number | null {
  if (lines.length === 0) {
    return null;
  }
  let sum = 0;
  for (const line of lines) {
    const parsed = pricedLineSchema.parse(line);
    sum += parsed.qty * parsed.unitPriceMinor;
  }
  return sum;
}

/**
 * Plain-text order body for WhatsApp / n8n (deterministic, no AI).
 * `totalMajor` is display units (e.g. dollars), not minor.
 */
export function generateOrderMessage(
  items: ReadonlyArray<CartItem>,
  code: string,
  totalMajor: number,
  currencyLabel = "USD",
): string {
  const parsedItems = cartItemsSchema.min(1).parse(items);
  const parsedCode = orderMessageSchema.shape.code.parse(code);
  const lines = parsedItems.map((item) => {
    const opt = optionsSuffix(item.options);
    return `${item.sku} x ${item.qty}${opt}`;
  });
  const totalStr = totalMajor.toFixed(2);
  return [
    parsedCode,
    ...lines,
    `Total: ${currencyLabel} ${totalStr}`,
    "El total final lo confirma el negocio.",
  ].join("\n");
}

export type OrderChannel = "telegram_ops" | "whatsapp_cloud";

/**
 * wa.me link to the BUSINESS number (Nicho B). Buyer deep-link is built in n8n (4T.4).
 */
export function buildWhatsAppLink(
  businessWaDigits: string,
  code: string,
  items: ReadonlyArray<CartItem>,
  totalMajor: number,
  currencyLabel = "USD",
): string {
  const phone = validatePhoneNumber(businessWaDigits);
  if (!phone.valid) {
    throw new Error(`Invalid business WhatsApp number: ${phone.error}`);
  }
  const parsedItems = cartItemsSchema.min(1).parse(items);
  const parsedCode = orderMessageSchema.shape.code.parse(code);
  const itemLines = parsedItems.map((item) => {
    const opt = optionsSuffix(item.options);
    return `${item.sku} x ${item.qty}${opt}`;
  });
  const text = [
    `Quiero hacer un pedido: ${parsedCode}`,
    ...itemLines,
    `Total: ${currencyLabel} ${totalMajor.toFixed(2)}`,
    "El total final lo confirma el negocio.",
  ].join("\n");
  return `https://wa.me/${phone.digits}?text=${encodeURIComponent(text)}`;
}

export type OrderPayloadInput = {
  code: string;
  items: ReadonlyArray<CartItem>;
  totalMajor: number;
  currency?: string;
  /** Buyer phone (Nicho A only); omitted for Nicho B. */
  phone?: string;
  channel: OrderChannel;
};

/**
 * JSON string for DEV logs / future n8n body. Do not put secrets here.
 */
export function formatOrderPayload(input: OrderPayloadInput): string {
  const items = cartItemsSchema.min(1).parse(input.items);
  const code = orderMessageSchema.shape.code.parse(input.code);
  let phone: string | undefined;
  if (input.phone != null && input.phone !== "") {
    const v = validatePhoneNumber(input.phone);
    if (!v.valid) {
      throw new Error(v.error);
    }
    phone = v.digits;
  }
  return JSON.stringify({
    code,
    items,
    totalMajor: input.totalMajor,
    currency: input.currency ?? "USD",
    channel: input.channel,
    phone: phone ?? null,
  });
}

/**
 * Resolve build-time PUBLIC_ORDER_CHANNEL. Invalid/missing → telegram_ops.
 */
export function resolveOrderChannel(raw: string | undefined | null): {
  channel: OrderChannel;
  warning: string | null;
} {
  const value = raw == null ? "" : String(raw).trim();
  if (value === "telegram_ops" || value === "whatsapp_cloud") {
    return { channel: value, warning: null };
  }
  if (value === "") {
    return {
      channel: "telegram_ops",
      warning: "PUBLIC_ORDER_CHANNEL missing; using telegram_ops",
    };
  }
  return {
    channel: "telegram_ops",
    warning: `PUBLIC_ORDER_CHANNEL="${value}" invalid; using telegram_ops`,
  };
}
