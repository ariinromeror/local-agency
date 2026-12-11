/**
 * Qué foto de la galería se ve más (la que marca el punto activo), según lo que se deslizó.
 * `slideWidth <= 0` (ficha cerrada, sin medida) es la primera.
 */
export function dotIndex(
  scrollLeft: number,
  slideWidth: number,
  count: number,
): number {
  if (slideWidth <= 0 || count <= 0) return 0;
  return Math.min(count - 1, Math.max(0, Math.round(scrollLeft / slideWidth)));
}

/**
 * Fotos que se ven al elegir un color: las de ese color más las de «Todos» (las que no tienen color),
 * en el orden de siempre. Sin color elegido, o si no quedara ninguna, se ven todas.
 */
export function photosForColor(
  product: {
    imagenes: readonly string[];
    fotosPorColor: Readonly<Record<string, readonly string[]>>;
  },
  color: string | null,
): string[] {
  const all = [...product.imagenes];
  if (color === null) return all;
  const colored = new Set(Object.values(product.fotosPorColor).flat());
  const mine = new Set(product.fotosPorColor[color] ?? []);
  const shown = all.filter((url) => mine.has(url) || !colored.has(url));
  return shown.length > 0 ? shown : all;
}
