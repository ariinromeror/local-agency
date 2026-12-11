import {
  SIZE_LIMITS,
  addSize,
  sizeRange,
  sortSizes,
  type AddSizeError,
} from "@local-saas-engine/core/sizes";

/** Tallas del producto y lo escrito en la tablita de cantidades (clave `color|talla`). */
export interface SizeState {
  sizes: string[];
  cells: Record<string, string>;
}

const ERROR_TEXT: Record<AddSizeError, string> = {
  empty: "Escribe una talla.",
  too_long: `La talla puede tener hasta ${SIZE_LIMITS.nameMax} letras.`,
  repeated: "Esa talla ya está.",
  too_many: `Máximo ${SIZE_LIMITS.max} tallas`,
};

/** «Otra talla»: agrega la escrita; con error deja la lista igual y dice por qué. */
export function addTypedSize(
  sizes: string[],
  raw: string,
): { sizes: string[]; message: string } {
  const out = addSize(sizes, raw);
  if (out.error) return { sizes, message: ERROR_TEXT[out.error] };
  return { sizes: sortSizes(out.sizes), message: "" };
}

/** «Zapatos, del 35 al 44»: agrega las que falten; si no caben todas, no agrega ninguna. */
export function addRangeSizes(
  sizes: string[],
  fromRaw: string,
  toRaw: string,
): { sizes: string[]; message: string } {
  const range = sizeRange(Number(fromRaw.trim()), Number(toRaw.trim()));
  if (range.length === 0) {
    return {
      sizes,
      message: `Escribe dos números enteros, de menor a mayor (hasta ${SIZE_LIMITS.max} tallas).`,
    };
  }
  let next = sizes;
  for (const size of range) {
    const out = addSize(next, size);
    if (out.error === "too_many") {
      return { sizes, message: ERROR_TEXT.too_many };
    }
    if (out.error === null) next = out.sizes;
  }
  return { sizes: sortSizes(next), message: "" };
}

/** Quita una talla con las cantidades que tenía (con colores o sin ellos). */
export function dropSize(state: SizeState, size: string): SizeState {
  return {
    sizes: state.sizes.filter((s) => s !== size),
    cells: Object.fromEntries(
      Object.entries(state.cells).filter(
        ([key]) => key !== size && !key.endsWith(`|${size}`),
      ),
    ),
  };
}

/** Casilla fija (XS a XXL): marcar agrega la talla; desmarcar la quita con sus cantidades. */
export function toggleSize(
  state: SizeState,
  size: string,
  checked: boolean,
): { state: SizeState; message: string } {
  if (!checked) return { state: dropSize(state, size), message: "" };
  const out = addTypedSize(state.sizes, size);
  if (out.message !== "" && out.message !== ERROR_TEXT.repeated) {
    return { state, message: out.message };
  }
  return { state: { ...state, sizes: out.sizes }, message: "" };
}
