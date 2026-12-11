import { variantKey } from "@local-saas-engine/core/product-input";

/** La talla elegida al abrir la ficha: la primera que no está agotada ("" si no queda ninguna). */
export function firstAvailableOption(
  options: string[],
  soldOut: readonly string[],
): string {
  return options.find((o) => !soldOut.includes(o)) ?? "";
}

/** ¿Está en 0 esa combinación? Las claves son «Negro|M»; sin color, la talla sola; sin talla, el color solo. */
export function isSoldOut(
  agotadas: readonly string[],
  color: string | null,
  talla: string | null,
): boolean {
  return agotadas.includes(variantKey(color, talla));
}

/** Un color se agota cuando todas sus tallas están en 0 (sin tallas, cuando él mismo está en 0). */
export function isColorSoldOut(
  agotadas: readonly string[],
  color: string,
  tallas: readonly string[],
): boolean {
  if (tallas.length === 0) return isSoldOut(agotadas, color, null);
  return tallas.every((t) => isSoldOut(agotadas, color, t));
}

/**
 * Lo que el carrito guarda de la elección: `{ color, talla }` en productos con colores; `{ opcion }`
 * en los de siempre (igual que antes). Vacío en todo = sin opciones.
 */
export function buildCartOptions(
  color: string,
  talla: string,
  opcion: string,
): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  if (color) out.color = color;
  if (talla) out.talla = talla;
  if (!color && !talla && opcion) out.opcion = opcion;
  return Object.keys(out).length > 0 ? out : undefined;
}
