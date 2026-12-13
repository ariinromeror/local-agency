/**
 * Aprovecho de un ingrediente (1–100 %): de cada kilo comprado solo se usa esa parte.
 * Funciones puras en céntimos y cantidades; las usan owner-api y el panel.
 */

/** Precio de lo que de verdad se usa: precio × 100 ÷ aprovecho. Sin precio, null. */
export function realPriceMinor(
  priceMinor: number | null,
  yieldPct: number,
): number | null {
  if (priceMinor === null) return null;
  return Math.round((priceMinor * 100) / yieldPct);
}

/** Coste de una línea de receta (sin redondear; se redondea el total). Sin precio: 0. */
export function lineCostMinor(
  netQuantity: number,
  priceMinor: number | null,
  yieldPct: number,
): number {
  if (priceMinor === null) return 0;
  return (netQuantity * priceMinor * 100) / yieldPct;
}

/** Cantidad que hay que tener para servir la cantidad neta de la receta (3 decimales). */
export function grossQuantity(netQuantity: number, yieldPct: number): number {
  return Math.round(((netQuantity * 100) / yieldPct) * 1000) / 1000;
}
