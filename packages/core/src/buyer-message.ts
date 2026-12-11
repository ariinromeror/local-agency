/**
 * Mensaje cordial que el vendedor le envía al comprador por WhatsApp y el enlace que lo abre.
 * Lo usan el aviso de Telegram y el panel del dueño: una sola fuente del texto. Módulo puro
 * (sin Workers ni Node): el panel lo empaqueta para el navegador.
 */

export type BuyerMessageLine = {
  qty: number;
  name: string;
  options?: Record<string, unknown>;
};

export type BuyerMessageInput = {
  buyerName: string;
  storeName: string;
  orderCode: string;
  lines: BuyerMessageLine[];
  totalMinor: number;
  currency: string;
  /** Solo en pedidos a domicilio: se le muestra al comprador para que la confirme. */
  deliveryAddress?: string | null;
};

/**
 * «Negro · M» para un pedido con color y/o talla (`{ color, talla }`); `null` si no lleva ninguno
 * (productos de siempre: `{ opcion }`).
 */
export function colorSizeLabel(
  options: Record<string, unknown> | undefined,
): string | null {
  if (!options || !("color" in options || "talla" in options)) return null;
  const label = [options["color"], options["talla"]]
    .filter((v): v is string => typeof v === "string" && v !== "")
    .join(" · ");
  return label === "" ? null : label;
}

/** Cómo se lee la opción de una línea: «Negro · M»; sin color, sus valores («M», «grande, sin sal»). */
export function orderOptionsLabel(
  options: Record<string, unknown> | undefined,
): string {
  return (
    colorSizeLabel(options) ??
    (options ? Object.values(options).map(String).join(", ") : "")
  );
}

function lineText(line: BuyerMessageLine): string {
  const label = orderOptionsLabel(line.options);
  const opt = label ? ` (${label})` : "";
  return `• ${line.qty} × ${line.name}${opt}`;
}

export function buildBuyerMessage(input: BuyerMessageInput): string {
  const storeName = input.storeName.replace(/\s+/g, " ").trim();
  const major = (input.totalMinor / 100).toFixed(2);
  const address = (input.deliveryAddress ?? "").replace(/\s+/g, " ").trim();
  return [
    `¡Hola ${input.buyerName}! Muchas gracias por ${
      storeName ? `comprar con nosotros en ${storeName}` : "tu compra"
    }.`,
    "",
    `Recibimos tu pedido ${input.orderCode}:`,
    ...input.lines.map(lineText),
    "",
    `Total: ${input.currency} ${major}`,
    "",
    ...(address
      ? [
          `Entrega a domicilio en: ${address}`,
          "Si la dirección no es correcta, respóndenos con la correcta.",
          "",
        ]
      : []),
    "En un momento te escribimos para coordinar el pago y la entrega. ¡Que lo disfrutes!",
  ].join("\n");
}

/** Enlace de WhatsApp con el texto ya escrito; null si el teléfono no tiene dígitos. */
export function buyerWhatsAppUrl(phone: string, text: string): string | null {
  const digits = String(phone ?? "").replace(/\D/g, "");
  return digits
    ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}`
    : null;
}
