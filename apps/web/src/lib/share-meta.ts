/** Reglas puras de la vista previa al compartir el enlace (Open Graph y Twitter). */

import { isPlaceholderImage } from "./product-image";

export type ShareMeta = {
  title: string;
  description: string;
  /** Dirección absoluta de esta página; null si la tienda no conoce su dirección pública. */
  url: string | null;
  /** Foto absoluta; null si no hay una real y alcanzable desde fuera. */
  image: string | null;
  card: "summary_large_image" | "summary";
};

/** Origen https de la tienda (sin ruta ni barra final); null si falta o no es https válido. */
export function siteOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.trim());
    return u.protocol === "https:" ? u.origin : null;
  } catch {
    return null;
  }
}

/** Ruta con `/` + origen, o dirección https tal cual; todo lo demás (o sin origen) es null. */
export function absoluteUrl(
  origin: string | null,
  path: string,
): string | null {
  const value = path.trim();
  if (/^https:\/\//i.test(value)) return value;
  if (value.startsWith("/") && !value.startsWith("//") && origin) {
    return `${origin}${value}`;
  }
  return null;
}

export function shareMeta(input: {
  siteUrl: string | undefined;
  pathname: string;
  title: string;
  description: string;
  products: { sku: string; imagenSrc: string }[];
}): ShareMeta {
  const origin = siteOrigin(input.siteUrl);
  let image: string | null = null;
  for (const p of input.products) {
    if (isPlaceholderImage(p.imagenSrc)) continue;
    image = absoluteUrl(origin, p.imagenSrc);
    if (image) break;
  }
  return {
    title: input.title,
    description: input.description,
    url: origin ? absoluteUrl(origin, input.pathname) : null,
    image,
    card: image ? "summary_large_image" : "summary",
  };
}
