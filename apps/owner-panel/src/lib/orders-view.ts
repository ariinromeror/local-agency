import { dayInZone, timeInZone } from "@local-saas-engine/core/local-day";
import {
  buildBuyerMessage,
  buyerWhatsAppUrl,
  orderOptionsLabel,
} from "@local-saas-engine/core/order";
import type { OwnerOrder, OwnerOrderLine, ShortItem } from "./orders-types";

/** Funciones puras de las pantallas Inicio y Pedidos (sin DOM, fáciles de probar). */

/** `USD 19.00` */
export function moneyText(minor: number, currency: string): string {
  return `${currency} ${(minor / 100).toFixed(2)}`;
}

/**
 * «hace un momento», «hace 5 min», «hace 3 h» o, pasado un día, `dd/mm hh:mm` en la zona horaria
 * del negocio (no la del celular, para que cuadre con los títulos de día).
 */
export function agoText(iso: string, now: number, timeZone: string): string {
  const then = new Date(iso);
  const time = then.getTime();
  if (Number.isNaN(time)) return "";
  const minutes = Math.floor((now - time) / 60_000);
  if (minutes < 1) return "hace un momento";
  if (minutes < 60) return `hace ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `hace ${hours} h`;
  const [, month, day] = dayInZone(time, timeZone).split("-");
  return `${day}/${month} ${timeInZone(time, timeZone)}`;
}

export function fulfillmentText(f: "pickup" | "delivery"): string {
  return f === "delivery" ? "Envío a domicilio" : "Retira en tienda";
}

type LineLike = Pick<OwnerOrderLine, "qty" | "name"> &
  Partial<Pick<OwnerOrderLine, "options" | "sku">>;

/** «2 × Vestido rojo (rojo · M)»; sin opciones, sin paréntesis. Sin nombre usa el SKU. */
export function lineText(line: LineLike): string {
  const name = line.name?.trim() ? line.name : (line.sku ?? "Producto");
  const options = orderOptionsLabel(line.options);
  return `${line.qty} × ${name}${options ? ` (${options})` : ""}`;
}

export function shortText(item: ShortItem): string {
  const option =
    item.option === undefined
      ? ""
      : ` (${item.option === "" ? "sin opción" : item.option.replace("|", " · ")})`;
  return `${item.name}${option}: pidieron ${item.qty}, quedan ${item.stock}`;
}

/** Enlace de WhatsApp con el mensaje al comprador; null si el pedido no trae teléfono. */
export function confirmWhatsAppUrl(
  order: OwnerOrder,
  store: { name: string; currency: string },
): string | null {
  const text = buildBuyerMessage({
    buyerName: order.buyerName,
    storeName: store.name,
    orderCode: order.code,
    lines: order.lines.map((line) => ({
      qty: line.qty,
      name: line.name?.trim() ? line.name : line.sku,
      options: line.options ?? {},
    })),
    totalMinor: order.totalMinor,
    currency: store.currency,
    deliveryAddress:
      order.fulfillment === "delivery" ? order.deliveryAddress : null,
  });
  return buyerWhatsAppUrl(order.buyerPhone, text);
}

/** Abre WhatsApp; `false` si el navegador bloqueó la ventana (hay que mostrar el enlace). */
export function openWhatsApp(
  url: string,
  open: (u: string) => Window | null,
): boolean {
  return open(url) !== null;
}
