import { PRODUCT_LIMITS } from "@local-saas-engine/core/product-input";

/** Agrega fotos a la lista hasta el tope; devuelve cuántas no cupieron. */
export function addPhotos(
  list: string[],
  urls: string[],
  max: number = PRODUCT_LIMITS.photosMax,
): { list: string[]; skipped: number } {
  const room = Math.max(0, max - list.length);
  const taken = urls.slice(0, room);
  return { list: [...list, ...taken], skipped: urls.length - taken.length };
}

/** Quita la foto de ese lugar; la siguiente pasa a ser portada si era la primera. */
export function removePhoto(list: string[], index: number): string[] {
  if (index < 0 || index >= list.length) return list;
  return list.filter((_, i) => i !== index);
}

/** La foto elegida pasa a la posición 0; las demás conservan su orden. */
export function makeCover(list: string[], index: number): string[] {
  if (index < 0 || index >= list.length) return list;
  return [list[index]!, ...list.filter((_, i) => i !== index)];
}

type PhotoColors = Record<string, string>;

/** Al quitar una foto, se va también su color. */
export function removePhotoColor(map: PhotoColors, url: string): PhotoColors {
  return Object.fromEntries(Object.entries(map).filter(([u]) => u !== url));
}

/** Al quitar un color, sus fotos quedan en «Todos»: la foto no se borra. */
export function clearColorFromPhotos(
  map: PhotoColors,
  color: string,
): PhotoColors {
  return Object.fromEntries(Object.entries(map).filter(([, c]) => c !== color));
}

/** Pone el color de una foto; vacío = «Todos» (sin entrada). */
export function setPhotoColor(
  map: PhotoColors,
  url: string,
  color: string,
): PhotoColors {
  const rest = removePhotoColor(map, url);
  return color === "" ? rest : { ...rest, [url]: color };
}
