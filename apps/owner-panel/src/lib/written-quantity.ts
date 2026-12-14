import { parseDecimal } from "./platos-calc";

export type WrittenUnit = "kg" | "g" | "l" | "ml" | "ud";

export type Written = {
  name: string;
  quantity: number | null;
  unit: WrittenUnit | null;
};

const UNITS = new Set(["kg", "g", "l", "ml", "ud"]);

/** Lo que escribe el dueño en «Algo más que compré»: «tomate 2 kg», «200g», «huevos 2», «leche». */
export function parseWritten(text: string): Written | null {
  const clean = text.trim().replace(/\s+/g, " ");
  if (clean === "") return null;
  const m = /^(.*?)\s*(\d+(?:[.,]\d+)?)\s*([a-zA-Z]+)?$/.exec(clean);
  if (!m) return { name: clean, quantity: null, unit: null };
  const unitText = (m[3] ?? "").toLowerCase();
  const quantity = parseDecimal(m[2]!);
  if (m[3] !== undefined && !UNITS.has(unitText)) {
    // «Tomate 2x» o «B12»: no es una cantidad, es parte del nombre.
    return { name: clean, quantity: null, unit: null };
  }
  return {
    name: m[1]!.trim(),
    quantity,
    unit: m[3] === undefined ? null : (unitText as WrittenUnit),
  };
}
