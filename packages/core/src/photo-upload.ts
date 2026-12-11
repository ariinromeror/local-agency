/** Sube las tres versiones de una foto a R2 con las URLs firmadas que dio la API. */

import { shrinkVariants, type PhotoVariants } from "./photo.js";
import type { PhotoWidth } from "./photo-variants.js";
import type { PhotoFormat } from "./r2-upload.js";

export type UploadAnswer = {
  publicUrl: string;
  uploads: {
    width: PhotoWidth;
    uploadUrl: string;
    headers: Record<string, string>;
  }[];
};

export type UploadRequest = (body: {
  sizes: Record<PhotoWidth, number>;
  format: PhotoFormat;
}) => Promise<UploadAnswer>;

type Options = {
  shrink?: (file: File | Blob) => Promise<PhotoVariants>;
  /** Esperas antes de cada reintento (ms): a los 2 s y a los 5 s. */
  waits?: readonly number[];
};

const DEFAULT_WAITS = [2000, 5000] as const;

function wait(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function putWithRetry(
  put: typeof fetch,
  url: string,
  headers: Record<string, string>,
  body: Blob,
  waits: readonly number[],
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    let retryable: boolean;
    try {
      const res = await put(url, { method: "PUT", headers, body });
      if (res.ok) return;
      retryable = res.status >= 500; // un 4xx (firma vencida, tamaño) no se arregla reintentando
    } catch {
      retryable = true; // se cortó la red
    }
    const delay = waits[attempt];
    if (!retryable || delay === undefined) throw new Error("upload_failed");
    await wait(delay);
  }
}

/**
 * Reduce la foto a tres versiones, pide la subida y las manda todas. Devuelve la dirección de la de
 * 800 px; si falla cualquiera no devuelve ninguna.
 */
export async function uploadPhotoVariants(
  file: File | Blob,
  request: UploadRequest,
  put: typeof fetch = fetch,
  options: Options = {},
): Promise<string> {
  const variants = await (options.shrink ?? shrinkVariants)(file);
  const waits = options.waits ?? DEFAULT_WAITS;
  const answer = await request({
    sizes: {
      400: variants.blobs[400].size,
      800: variants.blobs[800].size,
      1600: variants.blobs[1600].size,
    },
    format: variants.format,
  });
  await Promise.all(
    answer.uploads.map((u) =>
      putWithRetry(put, u.uploadUrl, u.headers, variants.blobs[u.width], waits),
    ),
  );
  return answer.publicUrl;
}
