/** Reduce la foto en el navegador antes de subirla: lado largo 1200 px, JPEG, máx. 300 KB. */

import {
  PHOTO_WIDTHS,
  type PhotoExt,
  type PhotoWidth,
} from "./photo-variants.js";
import { PHOTO_MAX_BYTES, type PhotoFormat } from "./r2-upload.js";

const LONG_SIDE = 1200;
const MAX_BYTES = 300 * 1024;
const QUALITIES = [0.8, 0.6] as const;

export class PhotoError extends Error {
  constructor(readonly reason: "too_large" | "unreadable") {
    super(reason === "too_large" ? "photo_too_large" : "photo_unreadable");
    this.name = "PhotoError";
  }
}

export type Size = { width: number; height: number };

/** Piezas del navegador; se cambian en las pruebas. */
export type PhotoDeps = {
  read: () => Promise<Size>;
  /** `mime` por defecto es JPEG (el camino de antes); las tres versiones piden WebP o JPEG. */
  encode: (
    size: Size,
    quality: number,
    mime?: "image/webp" | "image/jpeg",
  ) => Promise<Blob>;
};

export function targetSize(
  width: number,
  height: number,
  longSide: number = LONG_SIDE,
): Size {
  const long = Math.max(width, height);
  if (long <= longSide) return { width, height };
  const scale = longSide / long;
  return {
    width: Math.round(width * scale),
    height: Math.round(height * scale),
  };
}

export type CoverCrop = {
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  outW: number;
  outH: number;
};

/** Recorte centrado 16:9 para la portada; sale a 1600 px de ancho (o menos si la foto es chica). */
export function coverCrop(width: number, height: number): CoverCrop {
  const wide = width / height > 16 / 9;
  const sw = wide ? (height * 16) / 9 : width;
  const sh = wide ? height : (width * 9) / 16;
  const outW = Math.min(1600, Math.round(sw));
  return {
    sx: (width - sw) / 2,
    sy: (height - sh) / 2,
    sw,
    sh,
    outW,
    outH: Math.round((outW * 9) / 16),
  };
}

export async function shrinkWith(deps: PhotoDeps): Promise<Blob> {
  let source: Size;
  try {
    source = await deps.read();
  } catch {
    throw new PhotoError("unreadable");
  }
  const size = targetSize(source.width, source.height);
  for (const quality of QUALITIES) {
    let blob: Blob;
    try {
      blob = await deps.encode(size, quality);
    } catch {
      throw new PhotoError("unreadable");
    }
    if (blob.size <= MAX_BYTES) return blob;
  }
  throw new PhotoError("too_large");
}

/** WebP si el navegador sabe guardarlo; si devuelve otro tipo (Safari da PNG sin avisar), JPEG. */
export async function bestFormat(deps: PhotoDeps): Promise<PhotoFormat> {
  try {
    const blob = await deps.encode({ width: 1, height: 1 }, 0.8, "image/webp");
    return blob.type === "image/webp" ? "webp" : "jpeg";
  } catch {
    return "jpeg";
  }
}

export type PhotoVariants = {
  format: PhotoFormat;
  ext: PhotoExt;
  blobs: Record<PhotoWidth, Blob>;
};

/** Las tres versiones (400, 800 y 1600 px de lado largo, sin agrandar), cada una dentro de su tope. */
async function shrinkVariantsWith(deps: PhotoDeps): Promise<PhotoVariants> {
  const format = await bestFormat(deps);
  const mime = format === "webp" ? "image/webp" : "image/jpeg";
  let source: Size;
  try {
    source = await deps.read();
  } catch {
    throw new PhotoError("unreadable");
  }
  const blobs: Partial<Record<PhotoWidth, Blob>> = {};
  for (const width of PHOTO_WIDTHS) {
    const size = targetSize(source.width, source.height, width);
    let fit: Blob | null = null;
    for (const quality of QUALITIES) {
      let blob: Blob;
      try {
        blob = await deps.encode(size, quality, mime);
      } catch {
        throw new PhotoError("unreadable");
      }
      if (blob.size <= PHOTO_MAX_BYTES[width]) {
        fit = blob;
        break;
      }
    }
    if (!fit) throw new PhotoError("too_large");
    blobs[width] = fit;
  }
  return {
    format,
    ext: format === "webp" ? "webp" : "jpg",
    blobs: blobs as Record<PhotoWidth, Blob>,
  };
}

function canvasDeps(file: File | Blob): PhotoDeps {
  let bitmap: ImageBitmap | null = null;
  return {
    read: async () => {
      bitmap = await createImageBitmap(file);
      return { width: bitmap.width, height: bitmap.height };
    },
    encode: (size, quality, mime = "image/jpeg") =>
      new Promise<Blob>((resolve, reject) => {
        const canvas = document.createElement("canvas");
        canvas.width = size.width;
        canvas.height = size.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return reject(new Error("canvas"));
        ctx.fillStyle = "#ffffff"; // un PNG con fondo transparente no debe quedar negro
        ctx.fillRect(0, 0, size.width, size.height);
        // Sin foto cargada (la sonda de formato de 1×1) basta el fondo blanco.
        if (bitmap) ctx.drawImage(bitmap, 0, 0, size.width, size.height);
        canvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error("toBlob"))),
          mime,
          quality,
        );
      }),
  };
}

/** Las tres versiones de una foto, hechas en el navegador (usa un lienzo). */
export function shrinkVariants(
  file: File | Blob,
  deps?: PhotoDeps,
): Promise<PhotoVariants> {
  return shrinkVariantsWith(deps ?? canvasDeps(file));
}

/**
 * Portada: recorta 16:9 en un lienzo y lo devuelve sin pérdida (PNG) para que `shrinkVariants`
 * saque de ahí las tres versiones sin comprimir dos veces.
 */
export async function coverPhoto(file: File): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new PhotoError("unreadable");
  }
  const c = coverCrop(bitmap.width, bitmap.height);
  const canvas = document.createElement("canvas");
  canvas.width = c.outW;
  canvas.height = c.outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new PhotoError("unreadable");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, c.outW, c.outH);
  ctx.drawImage(bitmap, c.sx, c.sy, c.sw, c.sh, 0, 0, c.outW, c.outH);
  const blob = await new Promise<Blob | null>((r) =>
    canvas.toBlob(r, "image/png"),
  );
  if (!blob) throw new PhotoError("unreadable");
  return blob;
}
