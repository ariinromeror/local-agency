import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "./contrast.js";
import {
  ACCENTS,
  FONT_PAIRS,
  PALETTES,
  THEMES_WITH_LOOKS,
  isKnownAccent,
  isKnownFontPair,
  isKnownPalette,
  lookCssVars,
  resolveLook,
  supportsLooks,
} from "./store-looks.js";

const SOFT_BEAUTY = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../templates/themes/soft-beauty.json",
);
const softBeauty = JSON.parse(readFileSync(SOFT_BEAUTY, "utf8")) as {
  colors: Record<string, string>;
};

const ID_SHAPE = /^[a-z0-9-]{2,40}$/;

describe("lista cerrada de looks", () => {
  it("marfil-cafe tiene los mismos colores que soft-beauty.json", () => {
    const marfil = PALETTES.find((p) => p.id === "marfil-cafe");
    expect(marfil?.colors).toEqual(softBeauty.colors);
  });

  it("hay 6 paletas, 3 pares y 6 acentos con ids únicos y bien formados", () => {
    expect(PALETTES).toHaveLength(6);
    expect(FONT_PAIRS).toHaveLength(3);
    expect(ACCENTS).toHaveLength(6);
    for (const list of [PALETTES, FONT_PAIRS, ACCENTS]) {
      const ids = list.map((x) => x.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of ids) expect(id).toMatch(ID_SHAPE);
    }
  });

  it("isKnown* reconoce solo ids de la lista", () => {
    expect(isKnownPalette("salvia")).toBe(true);
    expect(isKnownPalette("rojo")).toBe(false);
    expect(isKnownFontPair("moderna")).toBe(true);
    expect(isKnownFontPair("comic")).toBe(false);
    expect(isKnownAccent("azul")).toBe(true);
    expect(isKnownAccent("verde")).toBe(false);
  });

  it("solo Boutique soporta looks", () => {
    expect(THEMES_WITH_LOOKS).toEqual(["soft-beauty"]);
    expect(supportsLooks("soft-beauty")).toBe(true);
    expect(supportsLooks("apple-light")).toBe(false);
  });
});

describe("contraste de las paletas", () => {
  const PAIRS: [string, string][] = [
    ["ink", "canvas"],
    ["ink", "surface"],
    ["inkSoft", "canvas"],
    ["inkSoft", "surface"],
    ["accentText", "accent"],
    ["accent", "canvas"],
    ["accent", "surface"],
    ["onDark", "dark"],
  ];
  for (const p of PALETTES) {
    for (const [t, b] of PAIRS) {
      it(`${p.id}: ${t} sobre ${b} llega a 4.5`, () => {
        const c = p.colors as Record<string, string>;
        expect(contrastRatio(c[t] ?? "", c[b] ?? "")).toBeGreaterThanOrEqual(
          4.5,
        );
      });
    }
    for (const bg of ["canvas", "surface"] as const) {
      it(`${p.id}: sale sobre ${bg} llega a 4.5`, () => {
        expect(contrastRatio(p.sale, p.colors[bg])).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});

describe("contraste de cada acento en cada paleta", () => {
  for (const a of ACCENTS) {
    it(`${a.id}: accentText sobre accent llega a 4.5`, () => {
      expect(contrastRatio(a.accentText, a.accent)).toBeGreaterThanOrEqual(4.5);
    });
    for (const p of PALETTES) {
      for (const bg of ["canvas", "surface"] as const) {
        it(`${a.id} en ${p.id}: accent sobre ${bg} llega a 4.5`, () => {
          expect(contrastRatio(a.accent, p.colors[bg])).toBeGreaterThanOrEqual(
            4.5,
          );
        });
      }
    }
  }
});

describe("resolveLook", () => {
  it("sin ids devuelve {}", () => {
    expect(resolveLook("soft-beauty", {})).toEqual({});
  });

  it("un tema sin looks devuelve {}", () => {
    expect(resolveLook("apple-light", { palette_id: "salvia" })).toEqual({});
  });

  it("ids desconocidos se ignoran", () => {
    expect(
      resolveLook("soft-beauty", {
        palette_id: "nope",
        font_pair_id: "nope",
        accent_override: "nope",
      }),
    ).toEqual({});
  });

  it("paleta y letra se resuelven por separado", () => {
    const r = resolveLook("soft-beauty", {
      palette_id: "salvia",
      font_pair_id: "moderna",
    });
    expect(r.colors?.accent).toBe("#4a6552");
    expect(r.extras?.sale).toBeDefined();
    expect(r.fonts?.preload).toBe("/fonts/looks/dm-sans.woff2");
  });

  it("accent_override cambia solo accent y accentText", () => {
    const base = resolveLook("soft-beauty", { palette_id: "salvia" });
    const over = resolveLook("soft-beauty", {
      palette_id: "salvia",
      accent_override: "azul",
    });
    expect(over.colors?.accent).toBe("#375673");
    expect(over.colors?.accentText).toBe("#ffffff");
    expect({ ...over.colors, accent: 0, accentText: 0 }).toEqual({
      ...base.colors,
      accent: 0,
      accentText: 0,
    });
  });

  it("accent_override sin paleta parte de marfil-cafe", () => {
    const r = resolveLook("soft-beauty", { accent_override: "azul" });
    expect(r.colors?.accent).toBe("#375673");
    expect(r.colors?.canvas).toBe("#f7f3ed");
  });
});

describe("lookCssVars", () => {
  it("sin look no hay variables", () => {
    expect(lookCssVars({})).toEqual([]);
  });

  it("paleta, letras y acento dan las variables con sus nombres", () => {
    const salvia = PALETTES.find((p) => p.id === "salvia")!;
    const vars = lookCssVars(
      resolveLook("soft-beauty", {
        palette_id: "salvia",
        font_pair_id: "moderna",
      }),
    );
    expect(vars).toContainEqual(["--color-canvas", salvia.colors.canvas]);
    expect(vars).toContainEqual(["--look-decor", salvia.decor]);
    expect(vars.map(([k]) => k)).toEqual([
      "--font-display",
      "--font-body",
      "--color-ink",
      "--color-ink-soft",
      "--color-canvas",
      "--color-surface",
      "--color-line",
      "--color-accent",
      "--color-accent-text",
      "--color-dark",
      "--color-on-dark",
      "--color-on-dark-soft",
      "--look-decor",
      "--look-photo",
      "--look-sale",
    ]);
  });

  it("solo letras: solo las dos variables de letra", () => {
    const vars = lookCssVars(
      resolveLook("soft-beauty", { font_pair_id: "clasica" }),
    );
    expect(vars.map(([k]) => k)).toEqual(["--font-display", "--font-body"]);
  });
});
