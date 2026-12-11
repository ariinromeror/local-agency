/**
 * Telegram-ops checkout order: schemas, builder and server-side total recalculation. Split from order.ts (audit AR-07).
 */

import { z } from "zod";
import {
  ORDER_FULFILLMENT_METHODS,
  validateBuyerName,
  validateOrderFulfillment,
  type OrderFulfillmentMethod,
} from "./checkout-fields.js";
import { generateOrderCode } from "./order-code.js";
import {
  calculateTotal,
  cartItemsSchema,
  type CartItem,
  type PricedLine,
} from "./order-message.js";
import { validatePhoneNumber } from "./phone.js";

/**
 * Nicho A checkout order for Telegram (4T). No fetch/HMAC here.
 * `orientativeTotalMinor` is never authoritative — server recalculates later.
 * Historically excluded deliveryAddress (ADR-011); the Worker-facing
 * payload is now `telegramOpsCheckoutStorageOrderSchema` (ADR-019), which
 * includes it.
 */
const telegramOpsCheckoutOrderSchema = z.object({
  channel: z.literal("telegram_ops"),
  code: z
    .string()
    .regex(/^PED-[A-Z0-9]{8}$/, "code must be PED- + 8 alphanumeric chars"),
  buyerName: z.string().min(2).max(60),
  buyerPhone: z
    .string()
    .regex(/^\d{8,15}$/, "buyerPhone must be E.164 digits without +"),
  fulfillmentMethod: z.enum(ORDER_FULFILLMENT_METHODS),
  items: cartItemsSchema.min(1),
  orientativeTotalMinor: z.number().int().nonnegative(),
  currency: z.string().min(1),
  createdAt: z.number().int().positive(),
});

type TelegramOpsCheckoutOrder = z.infer<typeof telegramOpsCheckoutOrderSchema>;

/**
 * Superset of the Telegram payload; since ADR-019 this is what
 * checkout.astro actually sends — the Worker uses deliveryAddress for the
 * Telegram line and the Pedidos Sheet row.
 */
const telegramOpsCheckoutStorageOrderSchema =
  telegramOpsCheckoutOrderSchema.extend({
    deliveryAddress: z.string().min(5).max(200).nullable(),
  });

export type TelegramOpsCheckoutStorageOrder = z.infer<
  typeof telegramOpsCheckoutStorageOrderSchema
>;

export type BuildTelegramOpsCheckoutOrderInput = {
  items: ReadonlyArray<CartItem>;
  /** Catalog unit prices in major units (demo Sheet / build). */
  priceMajorBySku:
    ReadonlyMap<string, number> | Readonly<Record<string, number>>;
  buyerName: string;
  buyerPhone: string;
  fulfillmentMethod: string;
  deliveryAddress?: string | null;
  allowedFulfillment: ReadonlyArray<OrderFulfillmentMethod>;
  currency?: string;
  /** Inject for tests or to keep one PED- on retry. */
  code?: string;
  nowMs?: number;
  random?: () => number;
};

export type BuildTelegramOpsCheckoutOrderResult =
  | {
      ok: true;
      telegram: TelegramOpsCheckoutOrder;
      storage: TelegramOpsCheckoutStorageOrder;
    }
  | { ok: false; error: string };

function lookupPriceMajor(
  prices: BuildTelegramOpsCheckoutOrderInput["priceMajorBySku"],
  sku: string,
): number | undefined {
  if (prices instanceof Map) {
    return prices.get(sku);
  }
  const record = prices as Readonly<Record<string, number>>;
  const v = record[sku];
  return typeof v === "number" ? v : undefined;
}

/**
 * Build + Zod-validate a Nicho A checkout order in the browser (step 4.5 local).
 * No network. No HMAC. Ready for 4T to send later.
 */
export function buildTelegramOpsCheckoutOrder(
  input: BuildTelegramOpsCheckoutOrderInput,
): BuildTelegramOpsCheckoutOrderResult {
  let items: CartItem[];
  try {
    items = cartItemsSchema.min(1).parse(input.items);
  } catch {
    return {
      ok: false,
      error: "Tu carrito está vacío o tiene líneas inválidas",
    };
  }

  const name = validateBuyerName(input.buyerName);
  if (!name.valid) {
    return { ok: false, error: name.error };
  }

  const phone = validatePhoneNumber(input.buyerPhone);
  if (!phone.valid) {
    return { ok: false, error: phone.error };
  }

  const fulfillment = validateOrderFulfillment({
    method: input.fulfillmentMethod,
    address: input.deliveryAddress ?? null,
    allowed: input.allowedFulfillment,
  });
  if (!fulfillment.valid) {
    return { ok: false, error: fulfillment.error };
  }

  const lines: PricedLine[] = [];
  for (const item of items) {
    const major = lookupPriceMajor(input.priceMajorBySku, item.sku);
    if (major == null || !Number.isFinite(major) || major < 0) {
      return {
        ok: false,
        error: "No se pudo calcular el total orientativo",
      };
    }
    lines.push({
      qty: item.qty,
      unitPriceMinor: Math.round(major * 100),
    });
  }
  const orientativeTotalMinor = calculateTotal(lines);
  if (orientativeTotalMinor == null) {
    return {
      ok: false,
      error: "No se pudo calcular el total orientativo",
    };
  }

  const code =
    input.code != null && input.code !== ""
      ? input.code
      : generateOrderCode(input.random);
  const createdAt = input.nowMs ?? Date.now();

  try {
    const telegram = telegramOpsCheckoutOrderSchema.parse({
      channel: "telegram_ops",
      code,
      buyerName: name.value,
      buyerPhone: phone.digits,
      fulfillmentMethod: fulfillment.method,
      items,
      orientativeTotalMinor,
      currency: input.currency ?? "USD",
      createdAt,
    });
    const storage = telegramOpsCheckoutStorageOrderSchema.parse({
      ...telegram,
      deliveryAddress: fulfillment.address,
    });
    return { ok: true, telegram, storage };
  } catch {
    return { ok: false, error: "El pedido no es válido" };
  }
}

export type CatalogPriceRow = {
  sku: string;
  price_minor: number;
  available?: boolean;
};

/**
 * Server-side total from catalog_items. Ignores client orientativeTotalMinor.
 */
export function recalculateOrderTotalMinor(
  items: ReadonlyArray<CartItem>,
  catalog: ReadonlyArray<CatalogPriceRow>,
):
  | { ok: true; totalMinor: number; lines: PricedLine[] }
  | { ok: false; error: string } {
  let parsed: CartItem[];
  try {
    parsed = cartItemsSchema.min(1).parse(items);
  } catch {
    return { ok: false, error: "items_invalid" };
  }
  const bySku = new Map(catalog.map((r) => [r.sku.toUpperCase(), r] as const));
  const lines: PricedLine[] = [];
  for (const item of parsed) {
    const row = bySku.get(item.sku.toUpperCase());
    if (!row) {
      return { ok: false, error: `unknown_sku:${item.sku}` };
    }
    if (row.available === false) {
      return { ok: false, error: `unavailable_sku:${item.sku}` };
    }
    if (!Number.isInteger(row.price_minor) || row.price_minor < 0) {
      return { ok: false, error: `bad_price:${item.sku}` };
    }
    lines.push({ qty: item.qty, unitPriceMinor: row.price_minor });
  }
  const totalMinor = calculateTotal(lines);
  if (totalMinor == null) {
    return { ok: false, error: "empty_total" };
  }
  return { ok: true, totalMinor, lines };
}
