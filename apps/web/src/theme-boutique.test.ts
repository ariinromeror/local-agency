import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const WEB = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path: string) => readFileSync(resolve(WEB, path), "utf8");
const SCOPE = 'html[data-theme="soft-beauty"]';

/** Selectores de primer nivel (dentro de @media también), sin @font-face ni @keyframes. */
function topSelectors(css: string): string[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const out: string[] = [];
  const walk = (src: string) => {
    let i = 0;
    while (i < src.length) {
      const open = src.indexOf("{", i);
      if (open === -1) break;
      const head = src.slice(i, open).trim();
      let depth = 1;
      let j = open + 1;
      while (j < src.length && depth > 0) {
        if (src[j] === "{") depth++;
        else if (src[j] === "}") depth--;
        j++;
      }
      const body = src.slice(open + 1, j - 1);
      if (head.startsWith("@media") || head.startsWith("@supports")) walk(body);
      else if (!head.startsWith("@font-face") && !head.startsWith("@keyframes"))
        out.push(...head.split(",").map((s) => s.trim()));
      i = j;
    }
  };
  walk(text);
  return out;
}

describe("theme-boutique.css", () => {
  const css = read("src/styles/theme-boutique.css");

  it("declara las tres tipografías desde /fonts/boutique", () => {
    expect(css.match(/@font-face/g)?.length).toBe(3);
    for (const f of ["jost", "instrument-serif", "instrument-serif-italic"]) {
      expect(css).toContain(`/fonts/boutique/${f}.woff2`);
    }
  });

  it("ninguna regla sale del tema Boutique (los demás temas no cambian)", () => {
    const outside = topSelectors(css).filter((s) => !s.startsWith(SCOPE));
    expect(outside).toEqual([]);
  });

  it("los colores salen de las variables, no escritos a mano", () => {
    const sinFallbacks = css.replace(/var\(--look-[a-z]+,[^)]*\)/g, "");
    for (const raw of [
      "#a77f76",
      "#e6dbcf",
      "#8f4a3b",
      "rgb(48 42 39",
      "rgb(247 243 237",
      "rgb(118 89 77",
      "rgb(167 127 118",
    ]) {
      expect(sinFallbacks, raw).not.toContain(raw);
    }
    expect(css).toContain("var(--look-decor, #a77f76)");
  });

  it("global.css la importa", () => {
    expect(read("src/styles/global.css")).toContain("theme-boutique.css");
  });
});

describe("Inicio de Boutique (tarjeta)", () => {
  const card = read("src/components/HomeCard.astro");
  const css = read("src/styles/theme-boutique.css");

  it("usa la foto de la clienta, la marca partida y el botón al catálogo", () => {
    expect(card).toContain("STORE.coverPhoto");
    expect(card).toContain("splitBrand(");
    expect(card).toContain("Ver catálogo");
    expect(card).toContain('href="/catalogo"');
    expect(card).toContain("data-has-photo");
  });

  it("lleva un velo para que el texto se lea sobre cualquier foto", () => {
    expect(card).toContain(".home-card-veil");
  });

  it("un nombre de una sola palabra se ve entero en serif grande", () => {
    expect(card).toContain("data-solo");
  });

  it("no muestra catálogo ni productos en el Inicio", () => {
    expect(card).not.toContain("STORE_PRODUCTS");
    expect(card).not.toContain("ProductCard");
  });

  it("index.astro la usa cuando el tema lo pide", () => {
    const index = read("src/pages/index.astro");
    expect(index).toContain("theme.layout?.homeCard");
    expect(index).toContain("<HomeCard");
  });

  it("ya no queda la portada de foto a pantalla completa", () => {
    expect(css).not.toContain(".hero[data-has-cover]");
    expect(css).not.toContain(".hero-brand");
  });
});

describe("BaseLayout", () => {
  const layout = read("src/layouts/BaseLayout.astro");

  it("marca el tema en <html> para que los estilos del tema se apliquen", () => {
    expect(layout).toContain("data-theme={theme.id}");
  });

  it("pide Google Fonts solo cuando el tema no trae su tipografía", () => {
    expect(layout).toContain("googleFontsUrl(theme)");
    expect(layout).not.toContain("fonts.googleapis.com/css2");
  });

  it("las fuentes de Boutique existen", () => {
    expect(existsSync(resolve(WEB, "public/fonts/boutique/jost.woff2"))).toBe(
      true,
    );
  });
});

describe("fuentes de las letras elegibles", () => {
  const fonts = read("src/styles/fonts-looks.css");
  const dir = resolve(WEB, "public/fonts/looks");

  it("declara cada archivo de /fonts/looks y todos existen", () => {
    const files = [...fonts.matchAll(/\/fonts\/looks\/([\w-]+\.woff2)/g)].map(
      (m) => m[1]!,
    );
    expect(files.length).toBe(6);
    for (const f of files) expect(existsSync(resolve(dir, f)), f).toBe(true);
    for (const fam of [
      "DM Serif Display",
      "DM Sans",
      "Playfair Display",
      "Nunito Sans",
    ]) {
      expect(fonts).toContain(`font-family: "${fam}"`);
    }
  });

  it("global.css la importa", () => {
    expect(read("src/styles/global.css")).toContain("fonts-looks.css");
  });

  it("LICENCIAS.md nombra la licencia y cada familia", () => {
    const lic = readFileSync(resolve(dir, "LICENCIAS.md"), "utf8");
    expect(lic).toContain("SIL Open Font License");
    for (const fam of [
      "DM Serif Display",
      "DM Sans",
      "Playfair Display",
      "Nunito Sans",
    ]) {
      expect(lic).toContain(fam);
    }
  });
});
