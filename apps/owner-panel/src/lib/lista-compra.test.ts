import { describe, expect, it } from "vitest";
import {
  loadDraft,
  saveDraft,
  shoppingGroups,
  suggestedQuantity,
  whatsappHref,
  whatsappText,
  type ShoppingDraft,
} from "./lista-compra";
import type { IngredientRow } from "./ingredientes-view";

const row = (o: Partial<IngredientRow> & { id: string }): IngredientRow => ({
  name: o.id,
  unit: "kg",
  priceMinor: 100,
  yieldPct: 100,
  realPriceMinor: 100,
  onHand: 1,
  minQuantity: 2,
  buyAt: null,
  dishCount: 0,
  missingPrice: false,
  ...o,
});

function memory(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, v),
  };
}

describe("suggestedQuantity", () => {
  it("2 × mínimo − lo que hay, hacia arriba a 0,1", () => {
    expect(suggestedQuantity(0.5, 2, "kg")).toBe(3.5);
    expect(suggestedQuantity(0.25, 1, "l")).toBe(1.8);
  });
  it("unidades: enteras y mínimo una", () => {
    expect(suggestedQuantity(3, 2, "ud")).toBe(1);
    expect(suggestedQuantity(1, 2, "ud")).toBe(3);
  });
  it("en kg, mínimo un paso de 0,1", () => {
    expect(suggestedQuantity(2, 2, "kg")).toBe(2);
    expect(suggestedQuantity(3.98, 2, "kg")).toBe(0.1);
  });
});

describe("shoppingGroups", () => {
  it("solo entra lo que se lleva y está en el mínimo o por debajo", () => {
    const g = shoppingGroups([
      row({ id: "a", onHand: 2, minQuantity: 2 }),
      row({ id: "b", onHand: 3, minQuantity: 2 }),
      row({ id: "c", onHand: null, minQuantity: 2 }),
      row({ id: "d", onHand: 0, minQuantity: null }),
    ]);
    expect(g.flatMap((x) => x.items.map((i) => i.ingredientId))).toEqual(["a"]);
  });
  it("sitios en orden, «Otros» al final", () => {
    const g = shoppingGroups([
      row({ id: "a", onHand: 0, buyAt: "Mercado" }),
      row({ id: "b", onHand: 0, buyAt: null }),
      row({ id: "c", onHand: 0, buyAt: "Makro" }),
    ]);
    expect(g.map((x) => x.place)).toEqual(["Makro", "Mercado", "Otros"]);
  });
  it("cantidad sugerida", () => {
    const g = shoppingGroups([row({ id: "a", onHand: 0.5, minQuantity: 2 })]);
    expect(g[0]!.items[0]!.quantity).toBe(3.5);
  });
});

describe("WhatsApp", () => {
  const groups = [
    {
      place: "Makro",
      items: [
        {
          ingredientId: "a",
          name: "Arroz",
          unit: "kg" as const,
          quantity: 3.5,
        },
      ],
    },
  ];
  it("texto con título, sitio y cantidades", () => {
    const t = whatsappText(groups, "Casa Pepe", "mar 15 dic");
    expect(t).toContain("Casa Pepe");
    expect(t).toContain("mar 15 dic");
    expect(t).toContain("Makro");
    expect(t).toContain("Arroz: 3,5 kg");
  });
  it("enlace codificado", () => {
    expect(whatsappHref("a b&c")).toBe("https://wa.me/?text=a%20b%26c");
  });
});

describe("borrador de la compra", () => {
  const draft: ShoppingDraft = {
    ticks: {
      a: { quantity: 2, paidMinor: 500 },
      b: { quantity: 1, paidMinor: null },
    },
    extras: [{ name: "Sal", quantity: 1, unit: "kg", paidMinor: null }],
  };
  it("guardar y leer da lo mismo", () => {
    const s = memory();
    saveDraft("u1", draft, s);
    expect(loadDraft("u1", s)).toEqual(draft);
  });
  it("otro usuario → vacío", () => {
    const s = memory();
    saveDraft("u1", draft, s);
    expect(loadDraft("u2", s)).toEqual({ ticks: {}, extras: [] });
  });
  it("texto roto → vacío", () => {
    const s = memory();
    s.setItem("shopping-draft:v1:u1", "{no");
    expect(loadDraft("u1", s)).toEqual({ ticks: {}, extras: [] });
  });
  it("sin almacenamiento no falla", () => {
    expect(loadDraft("u1", null)).toEqual({ ticks: {}, extras: [] });
    expect(() => saveDraft("u1", draft, null)).not.toThrow();
  });
});
