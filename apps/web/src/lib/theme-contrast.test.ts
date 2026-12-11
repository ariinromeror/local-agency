import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "./contrast.js";

const TEMPLATES = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../packages/templates",
);
const THEMES_DIR = resolve(TEMPLATES, "themes");

type ThemeColors = Record<string, string>;

const themes = readdirSync(THEMES_DIR)
  .filter((f) => f.endsWith(".json"))
  .map((f) => {
    const json = JSON.parse(readFileSync(resolve(THEMES_DIR, f), "utf8")) as {
      id: string;
      colors: ThemeColors;
    };
    return { id: json.id, colors: json.colors };
  });

/** Pares texto/fondo que la tienda usa; WCAG AA pide 4.5 para texto normal. */
const PAIRS: [text: string, background: string][] = [
  ["ink", "canvas"],
  ["ink", "surface"],
  ["inkSoft", "canvas"],
  ["inkSoft", "surface"],
  ["accentText", "accent"],
  ["onDark", "dark"],
];

describe("contrastRatio", () => {
  it("negro sobre blanco es 21", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 1);
  });

  it("un color sobre sí mismo es 1", () => {
    expect(contrastRatio("#777777", "#777777")).toBe(1);
  });
});

describe("contraste de los temas", () => {
  it("hay temas que revisar", () => {
    expect(themes.length).toBeGreaterThan(0);
  });

  for (const theme of themes) {
    // Un tema que trae sus propios colores de aviso los usa como texto sobre la tarjeta.
    for (const tone of ["ok", "danger"] as const) {
      if (!theme.colors[tone]) continue;
      it(`${theme.id}: ${tone} sobre surface llega a 4.5`, () => {
        const ratio = contrastRatio(theme.colors[tone], theme.colors.surface);
        expect(ratio).toBeGreaterThanOrEqual(4.5);
      });
    }
    for (const [text, bg] of PAIRS) {
      it(`${theme.id}: ${text} sobre ${bg} llega a 4.5`, () => {
        const ratio = contrastRatio(theme.colors[text], theme.colors[bg]);
        expect(ratio).toBeGreaterThanOrEqual(4.5);
      });
    }
  }

  it("todo tema sugerido en el manifiesto existe como archivo", () => {
    const manifest = JSON.parse(
      readFileSync(resolve(TEMPLATES, "manifest.json"), "utf8"),
    ) as { verticals: { suggestedThemes?: string[] }[] };
    const suggested = new Set(
      manifest.verticals.flatMap((v) => v.suggestedThemes ?? []),
    );
    expect(suggested.size).toBeGreaterThan(0);
    for (const id of suggested) {
      expect(existsSync(resolve(THEMES_DIR, `${id}.json`)), id).toBe(true);
    }
  });
});
