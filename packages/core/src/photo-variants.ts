/** Nombres de las tres versiones de cada foto (400, 800 y 1600 px) en R2. */

export const PHOTO_WIDTHS = [400, 800, 1600] as const;
export type PhotoWidth = (typeof PHOTO_WIDTHS)[number];
export type PhotoExt = "webp" | "jpg";

const URL800 = /^(.*)-800\.(webp|jpg)$/;
const STEM = /^[A-Za-z0-9.-]+$/;

export function newPhotoStem(now: number, random: string): string {
  return `${now}-${random}`;
}

export function variantKey(
  tenantId: string,
  stem: string,
  width: PhotoWidth,
  ext: PhotoExt,
): string {
  return `${tenantId}/${stem}-${width}.${ext}`;
}

/** Cambia el `-800` de la URL por otro ancho; null si no es una foto de R2. */
export function variantUrl(url800: string, width: PhotoWidth): string | null {
  const match = URL800.exec(url800);
  if (!match) return null;
  return `${match[1]}-${width}.${match[2]}`;
}

/** Las tres claves (400, 800 y 1600) de la foto de R2 cuya clave de 800 es `key800`. */
export function variantKeys(key800: string): string[] {
  return PHOTO_WIDTHS.map((w) => variantUrl(key800, w)).filter(
    (k): k is string => k !== null,
  );
}

export function photoSrcset(url: string): {
  src: string;
  srcset: string | null;
} {
  const parts = PHOTO_WIDTHS.map((w) => {
    const u = variantUrl(url, w);
    return u ? `${u} ${w}w` : null;
  });
  if (parts.some((p) => p === null)) return { src: url, srcset: null };
  return { src: url, srcset: parts.join(", ") };
}

/** Solo `<base>/<negocio>/<sello>-800.<ext>`, sin `..`, parámetros ni `#`. */
export function isOwnMediaUrl(
  base: string,
  tenantId: string,
  url: string,
): { stem: string; ext: PhotoExt } | null {
  const prefix = `${base.replace(/\/+$/, "")}/${tenantId}/`;
  if (!url.startsWith(prefix)) return null;
  const match = /^(.+)-800\.(webp|jpg)$/.exec(url.slice(prefix.length));
  if (!match) return null;
  const stem = match[1] as string;
  if (!STEM.test(stem) || stem.includes("..")) return null;
  return { stem, ext: match[2] as PhotoExt };
}
