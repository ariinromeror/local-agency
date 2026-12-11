/**
 * Foto de cada producto.
 * La imagen real la pone el negocio en su panel. Mientras
 * el catálogo traiga el dibujo de muestra (`demo-*.svg`) o nada, se muestra una
 * foto de muestra para que la tienda no se vea vacía. Créditos en
 * `public/images/muestra/creditos.json`.
 */

/** Foto de muestra por SKU del piloto (Horno del Barrio). */
export const SAMPLE_PHOTOS: Readonly<Record<string, string>> = {
  "PAN-01": "/images/muestra/pan-01.webp",
  "PAN-02": "/images/muestra/pan-02.webp",
  "PAN-03": "/images/muestra/pan-03.webp",
  "PAN-04": "/images/muestra/pan-04.webp",
  "PAN-05": "/images/muestra/pan-05.webp",
  "PAST-01": "/images/muestra/past-01.webp",
  "PAST-02": "/images/muestra/past-02.webp",
  "PAST-03": "/images/muestra/past-03.webp",
  "PAST-04": "/images/muestra/past-04.webp",
  "PAST-05": "/images/muestra/past-05.webp",
  "BEB-01": "/images/muestra/beb-01.webp",
  "BEB-02": "/images/muestra/beb-02.webp",
  "BEB-03": "/images/muestra/beb-03.webp",
};

const DEMO_SVG = /\/demo-[a-z0-9-]+\.svg(?:[?#].*)?$/i;

/** `true` si no hay imagen o es el dibujo de muestra. */
export function isPlaceholderImage(src: string | undefined): boolean {
  const value = (src ?? "").trim();
  return value === "" || DEMO_SVG.test(value);
}

/** Imagen que se pinta: la del negocio si es real; si no, la foto de muestra. */
export function resolveProductImage(product: {
  sku: string;
  imagenSrc: string;
}): string {
  if (!isPlaceholderImage(product.imagenSrc)) return product.imagenSrc;
  const sample = SAMPLE_PHOTOS[product.sku.trim().toUpperCase()];
  return sample ?? product.imagenSrc;
}

/**
 * Fotos de la ficha, en orden: la primera es la que se pinta hoy (`resolveProductImage`, que cae
 * a la foto de muestra si no hay una real); las demás, las https de `imagenes` sin repetir.
 * Nunca está vacía: un producto de una sola foto da una lista de largo 1.
 */
export function galleryImages(product: {
  sku: string;
  imagenSrc: string;
  imagenes?: string[];
}): string[] {
  const cover = resolveProductImage(product);
  const out = [cover];
  for (const url of product.imagenes ?? []) {
    if (url.startsWith("https://") && !out.includes(url)) out.push(url);
  }
  return out;
}
