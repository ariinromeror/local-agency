import { photoSrcset } from "@local-saas-engine/core/photo-variants";

export interface ImgAttrs {
  src: string;
  srcset?: string;
  sizes?: string;
  width: number;
  height: number;
  loading: "eager" | "lazy";
  fetchpriority?: "high";
  decoding: "async";
}

/**
 * Atributos de una foto de la tienda. Las fotos de R2 traen tres tamaños (`srcset`);
 * las viejas de Supabase no, y salen como siempre. `priority` es para lo que se ve al abrir.
 */
export function imgAttrs(
  url: string,
  opts: {
    sizes: string;
    priority: boolean;
    width: number;
    height: number;
  },
): ImgAttrs {
  const { src, srcset } = photoSrcset(url);
  const out: ImgAttrs = {
    src,
    width: opts.width,
    height: opts.height,
    loading: opts.priority ? "eager" : "lazy",
    decoding: "async",
  };
  if (srcset) {
    out.srcset = srcset;
    out.sizes = opts.sizes;
  }
  if (opts.priority) out.fetchpriority = "high";
  return out;
}
