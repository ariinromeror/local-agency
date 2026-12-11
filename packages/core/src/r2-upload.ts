/** Subida de fotos a R2: lo que piden las dos API y las tres URLs firmadas que devuelven. */

import {
  PHOTO_WIDTHS,
  newPhotoStem,
  variantKey,
  type PhotoExt,
  type PhotoWidth,
} from "./photo-variants.js";
import { presignPut } from "./r2-sign.js";

const R2_BUCKET = "mimbri-media";
const R2_CACHE_CONTROL = "public, max-age=31536000, immutable";
/** Las URLs firmadas vencen en 2 horas. */
const UPLOAD_SECONDS = 900;

/** Tope en bytes de cada versión: 60 KB, 180 KB y 450 KB. */
export const PHOTO_MAX_BYTES: Record<PhotoWidth, number> = {
  400: 60 * 1024,
  800: 180 * 1024,
  1600: 450 * 1024,
};

export type PhotoFormat = "webp" | "jpeg";
export type R2UploadRequest = {
  sizes: Record<PhotoWidth, number>;
  format: PhotoFormat;
};

export type R2Upload = {
  /** La versión de 800: la dirección que se guarda como foto del producto. */
  publicUrl: string;
  uploads: {
    width: PhotoWidth;
    uploadUrl: string;
    headers: { "content-type": string; "cache-control": string };
  }[];
};

/** `{ sizes: { "400", "800", "1600" }, format }` o null si algo no cuadra. */
export function parseR2UploadRequest(raw: unknown): R2UploadRequest | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const body = raw as Record<string, unknown>;
  const sizes = body["sizes"];
  const format = body["format"];
  if (format !== "webp" && format !== "jpeg") return null;
  if (sizes === null || typeof sizes !== "object" || Array.isArray(sizes)) {
    return null;
  }
  const out: Partial<Record<PhotoWidth, number>> = {};
  for (const w of PHOTO_WIDTHS) {
    const n = (sizes as Record<string, unknown>)[String(w)];
    if (typeof n !== "number" || !Number.isInteger(n) || n <= 0) return null;
    out[w] = n;
  }
  return { sizes: out as Record<PhotoWidth, number>, format };
}

export function photoTooLarge(sizes: Record<PhotoWidth, number>): boolean {
  return PHOTO_WIDTHS.some((w) => sizes[w] > PHOTO_MAX_BYTES[w]);
}

export type CreateR2UploadArgs = R2UploadRequest & {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Dirección pública de las fotos, p. ej. https://media.mimbri.com */
  publicBase: string;
  tenantId: string;
  now: Date;
  /** `<sello>-<aleatorio>`; lo pone quien llama (nunca el dueño). */
  stem?: string;
};

/** Tres URLs firmadas (una ruta, tamaño, tipo y caché firmados) y la dirección pública de la de 800. */
export async function createR2Upload(
  args: CreateR2UploadArgs,
): Promise<R2Upload> {
  const ext: PhotoExt = args.format === "webp" ? "webp" : "jpg";
  const contentType = args.format === "webp" ? "image/webp" : "image/jpeg";
  const stem =
    args.stem ??
    newPhotoStem(
      args.now.getTime(),
      crypto.randomUUID().replace(/-/g, "").slice(0, 12),
    );
  const uploads = await Promise.all(
    PHOTO_WIDTHS.map(async (width) => ({
      width,
      uploadUrl: await presignPut({
        accountId: args.accountId,
        accessKeyId: args.accessKeyId,
        secretAccessKey: args.secretAccessKey,
        bucket: R2_BUCKET,
        key: variantKey(args.tenantId, stem, width, ext),
        contentType,
        contentLength: args.sizes[width],
        cacheControl: R2_CACHE_CONTROL,
        now: args.now,
        expiresSeconds: UPLOAD_SECONDS,
      }),
      headers: {
        "content-type": contentType,
        "cache-control": R2_CACHE_CONTROL,
      },
    })),
  );
  const base = args.publicBase.replace(/\/+$/, "");
  return {
    publicUrl: `${base}/${variantKey(args.tenantId, stem, 800, ext)}`,
    uploads,
  };
}
