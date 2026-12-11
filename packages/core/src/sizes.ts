/** Tallas fijas que el editor ofrece como casillas, en este orden. */
export const SIZE_CHOICES = ["XS", "S", "M", "L", "XL", "XXL"] as const;

/** Hasta 20 tallas por producto; cada una de 1 a 12 caracteres. */
export const SIZE_LIMITS = { max: 20, nameMax: 12 } as const;

export type AddSizeError = "empty" | "too_long" | "repeated" | "too_many";

function same(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/**
 * Agrega una talla escrita a mano: recorta y junta espacios, no repite (sin distinguir
 * mayúsculas) y respeta los límites. Con error, devuelve la lista igual.
 */
export function addSize(
  sizes: string[],
  raw: string,
): { sizes: string[]; error: AddSizeError | null } {
  const clean = raw.replace(/\s+/g, " ").trim();
  if (clean === "") return { sizes, error: "empty" };
  if (clean.length > SIZE_LIMITS.nameMax) return { sizes, error: "too_long" };
  if (sizes.some((s) => same(s, clean))) return { sizes, error: "repeated" };
  if (sizes.length >= SIZE_LIMITS.max) return { sizes, error: "too_many" };
  return { sizes: [...sizes, clean], error: null };
}

/** «Del 35 al 44»: enteros desde 1, `from <= to`, a lo más 20 tallas; si no, `[]`. */
export function sizeRange(from: number, to: number): string[] {
  if (!Number.isInteger(from) || !Number.isInteger(to)) return [];
  if (from < 1 || from > to || to - from + 1 > SIZE_LIMITS.max) return [];
  return Array.from({ length: to - from + 1 }, (_, i) => String(from + i));
}

/** Orden al guardar: XS a XXL, luego números de menor a mayor, luego el resto como se escribió. */
export function sortSizes(sizes: string[]): string[] {
  const fixed: readonly string[] = SIZE_CHOICES;
  const isNumber = (s: string) => /^\d+(\.\d+)?$/.test(s);
  return [
    ...SIZE_CHOICES.filter((s) => sizes.includes(s)),
    ...sizes.filter(isNumber).sort((a, b) => Number(a) - Number(b)),
    ...sizes.filter((s) => !fixed.includes(s) && !isNumber(s)),
  ];
}

/** Tallas válidas: ≤ 20, cada una de 1 a 12 caracteres, sin repetir (sin distinguir mayúsculas). */
export function sizesAreValid(sizes: readonly string[]): boolean {
  if (sizes.length > SIZE_LIMITS.max) return false;
  const seen = new Set<string>();
  for (const s of sizes) {
    if (s.trim() === "" || s.length > SIZE_LIMITS.nameMax) return false;
    const key = s.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}
