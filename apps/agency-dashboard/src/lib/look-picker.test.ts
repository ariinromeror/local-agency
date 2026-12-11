import { describe, expect, it } from "vitest";
import { FONT_PAIRS, PALETTES } from "@local-saas-engine/core/store-looks";
import { fillLook, lookPatch, lookPickerHtml, readLook } from "./look-picker";

/** Sin DOM en las pruebas (entorno node): un contenedor falso con lo mínimo que usa look-picker. */
function fakeRoot(prefix: string): HTMLElement {
  const radios = PALETTES.map((p, i) => ({
    value: p.id,
    checked: i === 0,
  }));
  const selects: Record<string, { value: string }> = {
    [`${prefix}-font`]: { value: FONT_PAIRS[0]!.id },
    [`${prefix}-accent`]: { value: "" },
  };
  const root = {
    querySelectorAll: () => radios,
    querySelector: (sel: string) => {
      if (sel.includes(":checked"))
        return radios.find((r) => r.checked) ?? null;
      const id = /#([\w-]+)/.exec(sel)?.[1] ?? "";
      return selects[id] ?? null;
    },
  };
  return root as unknown as HTMLElement;
}

describe("lookPickerHtml", () => {
  const html = lookPickerHtml("create");

  it("has one radio per palette, the first one checked", () => {
    const radios = html.match(/<input[^>]*name="create-palette"[^>]*>/g) ?? [];
    expect(radios).toHaveLength(PALETTES.length);
    expect(PALETTES.length).toBe(6);
    expect(radios[0]).toContain('value="marfil-cafe"');
    expect(radios[0]).toContain("checked");
    expect(radios.slice(1).some((r) => r.includes("checked"))).toBe(false);
  });

  it("has the font options and the empty accent option", () => {
    expect(html.match(/<option[^>]*>/g)).toHaveLength(
      FONT_PAIRS.length + 1 + 6,
    );
    expect(html).toContain('<option value="">Igual que la paleta</option>');
    expect(html).toContain("Colores y letras");
  });

  it("escapes every label", () => {
    expect(lookPickerHtml('a"<b>')).not.toContain("<b>");
  });
});

describe("readLook / fillLook", () => {
  it("reads the defaults and round-trips a fill", () => {
    const root = fakeRoot("x");
    expect(readLook(root, "x")).toEqual({
      palette_id: "marfil-cafe",
      font_pair_id: "elegante",
      accent_override: "",
    });
    const second = PALETTES[1]!.id;
    fillLook(root, "x", {
      palette_id: second,
      font_pair_id: "clasica",
      accent_override: "salvia",
    });
    expect(readLook(root, "x")).toEqual({
      palette_id: second,
      font_pair_id: "clasica",
      accent_override: "salvia",
    });
    fillLook(root, "x", {});
    expect(readLook(root, "x")).toEqual({
      palette_id: "marfil-cafe",
      font_pair_id: "elegante",
      accent_override: "",
    });
  });
});

describe("lookPatch", () => {
  const v = {
    palette_id: "marfil-cafe",
    font_pair_id: "elegante",
    accent_override: "",
  };
  it("is empty for themes without looks", () => {
    expect(lookPatch("apple-light", v)).toEqual({});
  });
  it("includes the empty accent for themes with looks", () => {
    expect(lookPatch("soft-beauty", v)).toEqual(v);
  });
});
