/**
 * Lógica pura del pedido telegram_ops (sin I/O). Las reglas de nombre, teléfono y dirección
 * son las de `@local-saas-engine/core` (la misma que usa la tienda): una sola fuente.
 */

import {
  type BuyerMessageLine,
  buildBuyerMessage,
  buyerWhatsAppUrl,
  colorSizeLabel,
  validateBuyerName,
  validateDeliveryAddress,
  validatePhoneNumber,
} from "@local-saas-engine/core/order";
import type { LiveCatalog } from "./panel-catalog.js";

export type CatalogRow = {
  sku: string;
  priceMinor: number;
  available: boolean;
  /** Nombre del producto; solo para mensajes al comprador. */
  name?: string;
};

type OrderItem = {
  sku: string;
  qty: number;
  options?: Record<string, unknown>;
};

export type OrderInput = {
  channel: string;
  code: string;
  buyerName: string;
  buyerPhone: string;
  fulfillmentMethod: string;
  deliveryAddress?: string | null;
  currency?: string;
  orientativeTotalMinor?: number;
  items: OrderItem[];
};

/** One order line as it is stored: price per unit at the moment of the order. */
export type OrderLine = {
  sku: string;
  /** Nombre del producto en el catálogo al momento del pedido; null si la fila no lo tiene. */
  name: string | null;
  qty: number;
  options: Record<string, unknown>;
  unitPriceMinor: number;
};

/**
 * Lines to store, with the catalog's unit price at the moment of the order. Call it only
 * after recalculateTotalMinor accepted the items (it already rejected unknown SKUs), so the
 * stored lines add up to exactly the total that was recalculated.
 */
export function buildOrderLines(
  items: unknown,
  rows: CatalogRow[],
): OrderLine[] {
  if (!Array.isArray(items)) return [];
  const bySku = new Map(rows.map((r) => [r.sku, r]));
  const lines: OrderLine[] = [];
  for (const it of items) {
    const rec = (it ?? {}) as Record<string, unknown>;
    const sku = String(rec["sku"] ?? "")
      .trim()
      .toUpperCase();
    const row = bySku.get(sku);
    if (!row) continue;
    const options = rec["options"];
    lines.push({
      sku,
      name: row.name ?? null,
      qty: rec["qty"] as number,
      options:
        options && typeof options === "object" && !Array.isArray(options)
          ? (options as Record<string, unknown>)
          : {},
      unitPriceMinor: row.priceMinor,
    });
  }
  return lines;
}

const MAX_ITEMS = 50;
const MAX_QTY = 999;

export function liveToRows(live: LiveCatalog): CatalogRow[] {
  return live.products.map((p) => ({
    sku: p.sku,
    priceMinor: Math.round(p.precio * 100),
    available: p.disponible,
    ...(p.nombre ? { name: p.nombre } : {}),
  }));
}

export function validateOrderShape(order: unknown): string | null {
  if (!order || typeof order !== "object") return "invalid_order";
  const o = order as Record<string, unknown>;
  if (o["channel"] !== "telegram_ops") return "invalid_channel";
  if (!/^PED-[A-Z0-9]{8}$/.test(String(o["code"] ?? ""))) return "invalid_code";
  if (
    typeof o["buyerName"] !== "string" ||
    !validateBuyerName(o["buyerName"]).valid
  ) {
    return "invalid_buyer";
  }
  if (!validatePhoneNumber(String(o["buyerPhone"] ?? "")).valid) {
    return "invalid_phone";
  }
  if (!["pickup", "delivery"].includes(String(o["fulfillmentMethod"]))) {
    return "invalid_fulfillment";
  }
  if (String(o["fulfillmentMethod"]) === "delivery") {
    if (!validateDeliveryAddress(String(o["deliveryAddress"] ?? "")).valid) {
      return "invalid_address";
    }
  } else if (
    o["deliveryAddress"] !== undefined &&
    o["deliveryAddress"] !== null &&
    String(o["deliveryAddress"]).trim() !== ""
  ) {
    return "invalid_address";
  }
  if (
    !Array.isArray(o["items"]) ||
    o["items"].length < 1 ||
    o["items"].length > MAX_ITEMS
  ) {
    return "invalid_items";
  }
  for (const item of o["items"]) {
    if (!validOptions((item as Record<string, unknown> | null)?.["options"])) {
      return "invalid_items";
    }
  }
  return null;
}

const MAX_OPTION_KEYS = 6;
const MAX_OPTION_TEXT = 60;

/**
 * Las opciones de una línea (color, talla…) son un objeto de texto a texto, corto y sin
 * `<` ni `>`. Un arreglo o un objeto anidado se rechaza: saltaría la limpieza de normalizeOrder
 * y colaría líneas falsas en el aviso del dueño y en el WhatsApp (auditoría 2026-11-19).
 */
function validOptions(options: unknown): boolean {
  if (options === undefined || options === null) return true;
  if (typeof options !== "object" || Array.isArray(options)) return false;
  const entries = Object.entries(options);
  if (entries.length > MAX_OPTION_KEYS) return false;
  return entries.every(
    ([k, v]) =>
      k.length >= 1 &&
      k.length <= MAX_OPTION_TEXT &&
      typeof v === "string" &&
      v.length <= MAX_OPTION_TEXT &&
      !/[<>]/.test(k) &&
      !/[<>]/.test(v),
  );
}

/** Una sola línea: espacios, tabulaciones y saltos de línea colapsan a un espacio. */
function oneLine(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/**
 * Copia del pedido con el texto del comprador en una sola línea. validateOrderShape ya valida
 * nombre y dirección limpios; esta copia es la que se guarda y se avisa, para que la base,
 * Telegram, la hoja y el WhatsApp del comprador vean exactamente lo mismo y nadie pueda colar
 * líneas falsas («Total servidor: …») con saltos de línea. Llamar solo tras validateOrderShape.
 */
export function normalizeOrder(order: OrderInput): OrderInput {
  const items = order.items.map((it) => {
    if (!it || typeof it !== "object") return it;
    const options =
      it.options && typeof it.options === "object" && !Array.isArray(it.options)
        ? Object.fromEntries(
            Object.entries(it.options).map(([k, v]) => [
              oneLine(k),
              typeof v === "string" ? oneLine(v) : v,
            ]),
          )
        : it.options;
    return {
      ...it,
      sku: typeof it.sku === "string" ? oneLine(it.sku) : it.sku,
      ...(options !== undefined ? { options } : {}),
    };
  });
  return {
    ...order,
    buyerName: oneLine(order.buyerName),
    ...(typeof order.deliveryAddress === "string"
      ? { deliveryAddress: oneLine(order.deliveryAddress) }
      : {}),
    items,
  };
}

export type RecalcResult =
  { ok: true; totalMinor: number } | { ok: false; error: string };

export function recalculateTotalMinor(
  items: unknown,
  rows: CatalogRow[],
): RecalcResult {
  if (!Array.isArray(items) || items.length === 0) {
    return { ok: false, error: "items_invalid" };
  }
  const bySku = new Map(rows.map((r) => [r.sku, r]));
  let total = 0;
  for (const it of items) {
    const rec = (it ?? {}) as Record<string, unknown>;
    const sku = String(rec["sku"] ?? "")
      .trim()
      .toUpperCase();
    const qty = rec["qty"];
    if (
      !sku ||
      typeof qty !== "number" ||
      !Number.isInteger(qty) ||
      qty < 1 ||
      qty > MAX_QTY
    ) {
      return { ok: false, error: "items_invalid" };
    }
    const row = bySku.get(sku);
    if (!row) return { ok: false, error: `unknown_sku:${sku}` };
    if (!row.available) return { ok: false, error: `sku_unavailable:${sku}` };
    total += qty * row.priceMinor;
  }
  return { ok: true, totalMinor: total };
}

/**
 * ISO 4217 code of the business currency (3 letters), from the store the request came from.
 * Anything else falls back to USD. The currency is NEVER taken from the order the buyer
 * sends: the server total is shown with the business's currency (audit V-07).
 */
export function resolveStoreCurrency(raw: string | undefined): string {
  const code = (raw ?? "").trim().toUpperCase();
  return /^[A-Z]{3}$/.test(code) ? code : "USD";
}

/** Texto del aviso al dueño y los tramos en negrita (offset y largo en unidades UTF-16). */
export type TelegramAlert = {
  text: string;
  entities: { type: "bold"; offset: number; length: number }[];
};

export function formatTelegramMessage(
  order: OrderInput,
  serverTotalMinor: number,
  opts: {
    storeName: string;
    currency?: string;
    catalog?: CatalogRow[];
  },
): TelegramAlert {
  const lines = order.items.map((it) => {
    const entries = it.options ? Object.entries(it.options) : [];
    const colored = colorSizeLabel(it.options);
    const opt = colored
      ? ` (${colored})`
      : entries.length
        ? ` (${entries.map(([k, v]) => `${k}: ${String(v)}`).join(", ")})`
        : "";
    return `${it.sku} x ${it.qty}${opt}`;
  });
  const major = (serverTotalMinor / 100).toFixed(2);
  const currency = opts.currency ?? "USD"; // never order.currency: it is buyer input
  const phone = String(order.buyerPhone || "").replace(/\D/g, "");
  // Mensaje que el vendedor le envía al comprador: cordial, con el detalle del pedido.
  const storeName = opts.storeName.replace(/\s+/g, " ").trim();
  const names = new Map((opts.catalog ?? []).map((r) => [r.sku, r.name]));
  const buyerLines: BuyerMessageLine[] = order.items.map((it) => ({
    qty: it.qty,
    name: names.get(String(it.sku).toUpperCase()) ?? it.sku,
    ...(it.options ? { options: it.options } : {}),
  }));
  const waText = buildBuyerMessage({
    buyerName: order.buyerName,
    storeName,
    orderCode: order.code,
    lines: buyerLines,
    totalMinor: serverTotalMinor,
    currency,
    deliveryAddress: order.deliveryAddress ?? null,
  });
  const wa = buyerWhatsAppUrl(phone, waText) ?? "(sin teléfono)";
  const clientMinor = Number(order.orientativeTotalMinor);
  const tamperNote =
    Number.isFinite(clientMinor) && clientMinor !== serverTotalMinor
      ? `\n(nota interna: cliente envió ${clientMinor}; servidor usa ${serverTotalMinor})`
      : "";
  // Primera línea en negrita con la tienda; el nombre va en una sola línea.
  const title = `${storeName ? `${storeName} · ` : ""}Pedido nuevo ${order.code}`;
  const text =
    [
      title,
      `Comprador: ${order.buyerName}`,
      `Entrega: ${order.fulfillmentMethod}`,
      ...(order.fulfillmentMethod === "delivery"
        ? [`Dirección: ${order.deliveryAddress}`]
        : []),
      ...lines,
      `Total servidor: ${currency} ${major}`,
      `WhatsApp comprador: ${wa}`,
    ].join("\n") + tamperNote;
  return {
    text,
    entities: [{ type: "bold", offset: 0, length: title.length }],
  };
}
