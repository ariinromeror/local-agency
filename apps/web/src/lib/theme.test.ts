import { describe, expect, it } from "vitest";
import {
  applyLook,
  googleFontsUrl,
  lookIdsFromEnv,
  loadTheme,
  themeCssVariables,
  type ThemeTokens,
} from "./theme";

const BASE: ThemeTokens = {
  id: "prueba",
  fonts: { display: "A", body: "B" },
  colors: {
    ink: "#111111",
    inkSoft: "#555555",
    surface: "#ffffff",
    canvas: "#f5f5f5",
    line: "#dddddd",
    accent: "#0055aa",
    accentText: "#ffffff",
    dark: "#111111",
    onDark: "#ffffff",
    onDarkSoft: "rgba(255,255,255,0.7)",
  },
};

describe("themeCssVariables", () => {
  it("un tema claro sin extras no pisa los colores comunes", () => {
    const css = themeCssVariables(BASE);
    expect(css).toContain("--color-ink: #111111;");
    expect(css).not.toContain("--color-ok");
    expect(css).not.toContain("--color-danger");
    expect(css).toContain("color-scheme: light;");
  });

  it("un tema oscuro trae sus propios colores de aviso y color-scheme dark", () => {
    const css = themeCssVariables({
      ...BASE,
      scheme: "dark",
      colors: { ...BASE.colors, ok: "#8fd1a6", danger: "#f2968a" },
    });
    expect(css).toContain("--color-ok: #8fd1a6;");
    expect(css).toContain("--color-danger: #f2968a;");
    expect(css).toContain("color-scheme: dark;");
  });
});

describe("warm-bakery", () => {
  const theme = loadTheme("warm-bakery");

  it("es oscuro (negro madera con luz ámbar)", () => {
    expect(theme.scheme).toBe("dark");
  });

  it("trae el video de portada con su imagen de espera", () => {
    expect(theme.hero?.video).toMatch(/^\/video\/.+/);
    expect(theme.hero?.poster).toMatch(/^\/video\/.+\.webp$/);
  });
});

describe("temas sin video", () => {
  it("apple-light no trae video de portada", () => {
    expect(loadTheme("apple-light").hero).toBeUndefined();
  });
});

describe("soft-beauty (se ve como «Boutique»)", () => {
  const theme = loadTheme("soft-beauty");

  it("se llama Boutique y toma la paleta marfil y café del prototipo", () => {
    expect(theme.label).toBe("Boutique");
    expect(theme.colors.canvas).toBe("#f7f3ed");
    expect(theme.colors.accent).toBe("#76594d");
  });

  it("trae sus tipografías propias, servidas desde la tienda", () => {
    expect(theme.fonts.local).toBe(true);
    expect(theme.fonts.display).toContain("Instrument Serif");
    expect(theme.fonts.body).toContain("Jost");
  });

  it("oculta «Hoy en el mostrador» y «Cómo pedir» en Inicio", () => {
    expect(theme.layout?.hideHomeSections).toBe(true);
  });

  it("usa el Inicio de tarjeta, sin foto de muestra común", () => {
    expect(theme.layout?.homeCard).toBe(true);
    expect((theme as Record<string, unknown>).cover).toBeUndefined();
    expect(theme.hero).toBeUndefined();
  });

  it("los demás temas no cambian el Inicio", () => {
    for (const id of [
      "apple-light",
      "warm-bakery",
      "night-service",
      "urban-minimal",
    ]) {
      expect(loadTheme(id).layout, id).toBeUndefined();
    }
  });
});

describe("googleFontsUrl", () => {
  it("un tema con tipografía propia no pide nada a Google", () => {
    expect(googleFontsUrl(loadTheme("soft-beauty"))).toBeNull();
  });

  it("un tema común usa la URL de su tema o la de la tienda", () => {
    expect(googleFontsUrl(loadTheme("apple-light"))).toMatch(
      /^https:\/\/fonts\.googleapis\.com\//,
    );
  });
});

describe("applyLook", () => {
  const soft = loadTheme("soft-beauty");

  it("sin elección, las variables son idénticas a las de hoy", () => {
    expect(themeCssVariables(applyLook(soft, {}))).toBe(
      themeCssVariables(soft),
    );
    expect(applyLook(soft, {}).fonts.preload).toBeUndefined();
  });

  it("una paleta cambia los colores y emite los tonos de adorno", () => {
    const css = themeCssVariables(applyLook(soft, { palette_id: "salvia" }));
    expect(css).toContain("--color-canvas: #f4f5ef;");
    expect(css).toContain("--look-decor:");
    expect(css).toContain("--look-photo:");
    expect(css).toContain("--look-sale:");
  });

  it("solo un acento cambia el acento y no emite adornos", () => {
    const css = themeCssVariables(applyLook(soft, { accent_override: "azul" }));
    expect(css).toContain("--color-accent: #375673;");
    expect(css).not.toContain("--look-");
  });

  it("un par de letras cambia las fuentes y el preload", () => {
    const t = applyLook(soft, { font_pair_id: "moderna" });
    expect(themeCssVariables(t)).toContain('"DM Serif Display"');
    expect(t.fonts.preload).toBe("/fonts/looks/dm-sans.woff2");
  });

  it("un tema sin looks no cambia", () => {
    const t = loadTheme("apple-light");
    expect(applyLook(t, { palette_id: "salvia" })).toEqual(t);
  });
});

describe("lookIdsFromEnv", () => {
  it("recorta y pasa a minúsculas", () => {
    expect(lookIdsFromEnv({ PALETTE_ID: " Salvia " })).toEqual({
      palette_id: "salvia",
    });
  });

  it("lee los tres ids", () => {
    expect(
      lookIdsFromEnv({
        PALETTE_ID: "salvia",
        FONT_PAIR_ID: "moderna",
        ACCENT_ID: "azul",
      }),
    ).toEqual({
      palette_id: "salvia",
      font_pair_id: "moderna",
      accent_override: "azul",
    });
  });

  it("un valor con forma rara se omite", () => {
    expect(
      lookIdsFromEnv({ PALETTE_ID: "sal via;<x>", FONT_PAIR_ID: "" }),
    ).toEqual({});
  });
});
