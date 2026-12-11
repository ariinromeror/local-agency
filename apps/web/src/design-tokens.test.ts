import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const THEMES_DIR = resolve(WEB, "../../packages/templates/themes");

const read = (path: string) => readFileSync(resolve(WEB, path), "utf8");

const CLASSES = [
  ".btn-primary",
  ".btn-secondary",
  ".card",
  ".field",
  ".field-error",
  ".badge",
];

describe("DESIGN.md y global.css", () => {
  const design = read("DESIGN.md");
  const css = read("src/styles/global.css");

  it("DESIGN.md es corto (menos de 80 líneas)", () => {
    expect(design.split("\n").length).toBeLessThan(80);
  });

  it("cada token de DESIGN.md está definido en global.css", () => {
    const tokens = [...new Set(design.match(/`--[a-z0-9-]+`/g) ?? [])].map(
      (t) => t.slice(1, -1),
    );
    expect(tokens.length).toBeGreaterThan(10);
    for (const token of tokens) {
      expect(css, token).toContain(`${token}:`);
    }
  });

  it("DESIGN.md nombra las clases comunes y global.css las define", () => {
    for (const cls of CLASSES) {
      expect(design, cls).toContain(cls);
      expect(css, cls).toMatch(new RegExp(`\\${cls}\\s*[{,:]`));
    }
  });

  it("los temas comparten tipografía, salvo el que trae la suya en public/fonts", () => {
    const themes = readdirSync(THEMES_DIR)
      .filter((f) => f.endsWith(".json"))
      .map(
        (f) =>
          JSON.parse(readFileSync(resolve(THEMES_DIR, f), "utf8")) as {
            id: string;
            fonts: { display: string; body: string; local?: boolean };
          },
      );
    const common = themes.filter((t) => !t.fonts.local);
    expect(new Set(common.map((t) => JSON.stringify(t.fonts))).size).toBe(1);
    expect(JSON.stringify(common[0]?.fonts)).toContain("Bricolage Grotesque");
    const own = themes.filter((t) => t.fonts.local);
    expect(own.map((t) => t.id)).toEqual(["soft-beauty"]);
    for (const file of [
      "jost.woff2",
      "instrument-serif.woff2",
      "instrument-serif-italic.woff2",
    ]) {
      expect(
        existsSync(resolve(WEB, "public/fonts/boutique", file)),
        file,
      ).toBe(true);
    }
  });
});

describe("alias heredados", () => {
  it("ningún .astro ni .css usa los colores viejos ni .btn-crust", () => {
    const dir = resolve(WEB, "src");
    const files = (function walk(d: string): string[] {
      return readdirSync(d, { withFileTypes: true }).flatMap((e) =>
        e.isDirectory()
          ? walk(resolve(d, e.name))
          : /\.(astro|css)$/.test(e.name)
            ? [resolve(d, e.name)]
            : [],
      );
    })(dir);
    expect(files.length).toBeGreaterThan(10);
    const OLD = /--color-(leaf|crust|cocoa|flour|stone|paper)|btn-crust/;
    for (const f of files) {
      expect(readFileSync(f, "utf8"), f).not.toMatch(OLD);
    }
  });
});
