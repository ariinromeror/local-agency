import {
  parseDecimal,
  parseMinor,
  toBaseQuantity,
  type IngredientUnit,
  type QuantityUnit,
} from "./platos-calc";

/** Textos y cuentas de «Compras». Todo puro. */

/** 2.5 → «2,5»; 3 → «3»; hasta 3 decimales, sin ceros de más. */
export function formatQuantity(value: number): string {
  return String(Math.round(value * 1000) / 1000).replace(".", ",");
}

/** «Arroz · 2,5 kg»; si no se llevan sus compras, «Arroz · sin contar». */
export function stockLine(item: {
  name: string;
  onHand: number;
  unit: string;
  tracked: boolean;
}): string {
  if (!item.tracked) return `${item.name} · sin contar`;
  return `${item.name} · ${formatQuantity(item.onHand)} ${item.unit}`;
}

export type PurchaseBody = {
  ingredientId: string;
  quantity: number;
  totalMinor: number;
};

/** Lo que escribió el dueño en «Compré» → cuerpo para el servidor, o un aviso en palabras sencillas. */
export function purchaseBody(input: {
  ingredientId: string;
  unit: IngredientUnit;
  quantityText: string;
  written: QuantityUnit;
  paidText: string;
}): { ok: true; body: PurchaseBody } | { ok: false; error: string } {
  if (input.ingredientId === "") {
    return { ok: false, error: "Elige qué compraste." };
  }
  const amount = parseDecimal(input.quantityText);
  const quantity = amount === null ? 0 : toBaseQuantity(amount, input.written);
  if (quantity <= 0) return { ok: false, error: "Escribe cuánto compraste." };
  const totalMinor = parseMinor(input.paidText);
  if (totalMinor === null)
    return { ok: false, error: "Escribe cuánto pagaste." };
  return {
    ok: true,
    body: { ingredientId: input.ingredientId, quantity, totalMinor },
  };
}
