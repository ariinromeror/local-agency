import { formatQuantity, type IngredientRow } from "./ingredientes-view";
import type { IngredientUnit } from "./platos-calc";
import { DRAFT_PREFIX } from "./cache-clear";

/** Lista de la compra: qué falta, agrupado por sitio, y el borrador de lo marcado. Todo puro. */

/** 2 × mínimo − lo que hay, hacia arriba a 0,1 (kg/l) o a 1 (ud); mínimo un paso. */
export function suggestedQuantity(
  onHand: number,
  min: number,
  unit: IngredientUnit,
): number {
  const step = unit === "ud" ? 1 : 0.1;
  // Se trabaja en pasos enteros (décimas o unidades): evita errores de coma flotante.
  const steps = Math.max(
    1,
    Math.ceil(Math.round(((2 * min - onHand) / step) * 1e6) / 1e6),
  );
  return unit === "ud" ? steps : steps / 10;
}

type ShoppingItem = {
  ingredientId: string;
  name: string;
  unit: IngredientUnit;
  quantity: number;
};
export type ShoppingGroup = { place: string; items: ShoppingItem[] };

const OTHERS = "Otros";

/** Entra lo que se lleva (Tengo con número) y tiene Mínimo con Tengo ≤ Mínimo. */
export function shoppingGroups(rows: IngredientRow[]): ShoppingGroup[] {
  const byPlace = new Map<string, ShoppingItem[]>();
  for (const r of rows) {
    if (r.onHand === null || r.minQuantity === null) continue;
    if (r.onHand > r.minQuantity) continue;
    const place = r.buyAt ?? OTHERS;
    const list = byPlace.get(place) ?? [];
    list.push({
      ingredientId: r.id,
      name: r.name,
      unit: r.unit,
      quantity: suggestedQuantity(r.onHand, r.minQuantity, r.unit),
    });
    byPlace.set(place, list);
  }
  return [...byPlace.entries()]
    .sort(([a], [b]) =>
      a === OTHERS ? 1 : b === OTHERS ? -1 : a.localeCompare(b, "es"),
    )
    .map(([place, items]) => ({
      place,
      items: items.sort((a, b) => a.name.localeCompare(b.name, "es")),
    }));
}

export function whatsappText(
  groups: ShoppingGroup[],
  storeName: string,
  dayText: string,
): string {
  const lines = [`Lista de la compra · ${storeName} · ${dayText}`];
  for (const g of groups) {
    lines.push("", `${g.place}:`);
    for (const i of g.items) {
      lines.push(`- ${i.name}: ${formatQuantity(i.quantity)} ${i.unit}`);
    }
  }
  return lines.join("\n");
}

export const whatsappHref = (text: string): string =>
  `https://wa.me/?text=${encodeURIComponent(text)}`;

export type ShoppingDraft = {
  ticks: Record<string, { quantity: number; paidMinor: number | null }>;
  extras: {
    name: string;
    quantity: number;
    unit: IngredientUnit;
    paidMinor: number | null;
  }[];
};

const emptyDraft = (): ShoppingDraft => ({ ticks: {}, extras: [] });
const draftKey = (userId: string): string => `${DRAFT_PREFIX}${userId}`;

export function loadDraft(
  userId: string,
  storage: Storage | null,
): ShoppingDraft {
  if (!storage) return emptyDraft();
  try {
    const raw = storage.getItem(draftKey(userId));
    if (!raw) return emptyDraft();
    const v = JSON.parse(raw) as Partial<ShoppingDraft> | null;
    if (!v || typeof v.ticks !== "object" || !Array.isArray(v.extras)) {
      return emptyDraft();
    }
    return { ticks: v.ticks, extras: v.extras };
  } catch {
    return emptyDraft();
  }
}

export function saveDraft(
  userId: string,
  draft: ShoppingDraft,
  storage: Storage | null,
): void {
  if (!storage) return;
  try {
    storage.setItem(draftKey(userId), JSON.stringify(draft));
  } catch {
    // Sin sitio en el móvil: la lista sigue funcionando, solo no se recuerda.
  }
}
