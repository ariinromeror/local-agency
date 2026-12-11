/**
 * Load theme tokens for build-time CSS injection.
 * THEME_ID from env (Pages / local); default apple-light.
 * Never loads secrets — themes are public design tokens only.
 */
import { readFileSync, existsSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  lookCssVars,
  resolveLook,
  type LookIds,
} from "@local-saas-engine/core/store-looks";

export type ThemeTokens = {
  id: string;
  label?: string;
  /** Claro u oscuro: lo usan los controles del navegador (barras, campos). Por defecto claro. */
  scheme?: "light" | "dark";
  /**
   * Video de fondo de la portada, solo para rubros que lo tienen. `video` es la ruta sin
   * tamaño ni extensión: se sirven `${video}-720.mp4` (móvil) y `${video}-1080.mp4`.
   */
  hero?: {
    video: string;
    poster: string;
    /** Foto de ambiente para «Cómo pedir» (opcional). */
    photo?: string;
  };
  /**
   * Banderas del Inicio: un tema editorial oculta «Hoy en el mostrador» y «Cómo pedir»;
   * `homeCard` cambia la portada por marca arriba y una tarjeta con la foto de la clienta.
   */
  layout?: { hideHomeSections?: boolean; homeCard?: boolean };
  fonts: {
    display: string;
    body: string;
    google?: string;
    /** Tipografía propia servida desde `public/fonts`: no se pide nada a Google Fonts. */
    local?: boolean;
    /** Archivo de la letra de texto que conviene cargar primero (solo si hay letra elegida). */
    preload?: string;
  };
  /** Tonos de adorno de la paleta elegida: rosa, fondo de foto y precio de oferta. */
  extras?: { decor: string; photo: string; sale: string };
  colors: {
    ink: string;
    inkSoft: string;
    surface: string;
    canvas: string;
    line: string;
    accent: string;
    accentText: string;
    dark: string;
    onDark: string;
    onDarkSoft: string;
    /** Opcionales: un tema oscuro necesita verde y rojo más claros para leerse. */
    ok?: string;
    danger?: string;
  };
};

const ROOT = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../packages/templates/themes",
);

const DEFAULT_ID = "apple-light";

function resolveThemeId(): string {
  const raw = (
    process.env.THEME_ID ||
    process.env.PUBLIC_THEME_ID ||
    DEFAULT_ID
  )
    .trim()
    .toLowerCase();
  if (!/^[a-z0-9_-]{2,40}$/.test(raw)) return DEFAULT_ID;
  return raw;
}

export function loadTheme(themeId = resolveThemeId()): ThemeTokens {
  const path = resolve(ROOT, `${themeId}.json`);
  const fallback = resolve(ROOT, `${DEFAULT_ID}.json`);
  const file = existsSync(path) ? path : fallback;
  const data = JSON.parse(readFileSync(file, "utf8")) as ThemeTokens;
  return data;
}

/** Ids de paleta, letras y acento desde el entorno; lo que no tenga forma de id se omite. */
export function lookIdsFromEnv(
  env: Record<string, string | undefined> = process.env,
): LookIds {
  const clean = (v: string | undefined) => {
    const id = v?.trim().toLowerCase();
    return id && /^[a-z0-9-]{2,40}$/.test(id) ? id : undefined;
  };
  const out: LookIds = {};
  const palette = clean(env.PALETTE_ID);
  const font = clean(env.FONT_PAIR_ID);
  const accent = clean(env.ACCENT_ID);
  if (palette) out.palette_id = palette;
  if (font) out.font_pair_id = font;
  if (accent) out.accent_override = accent;
  return out;
}

/** Pisa colores, letras y adornos con la elección de la tienda (solo temas que la admiten). */
export function applyLook(theme: ThemeTokens, ids: LookIds): ThemeTokens {
  const look = resolveLook(theme.id, ids);
  return {
    ...theme,
    colors: look.colors ? { ...theme.colors, ...look.colors } : theme.colors,
    fonts: look.fonts ? { ...theme.fonts, ...look.fonts } : theme.fonts,
    ...(look.extras ? { extras: look.extras } : {}),
  };
}

const DEFAULT_GOOGLE_FONTS =
  "https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,300..700&family=Instrument+Sans:wght@400..600&display=swap";

/** URL de Google Fonts para la cabecera, o null si el tema trae su tipografía en `public/fonts`. */
export function googleFontsUrl(theme: ThemeTokens): string | null {
  if (theme.fonts.local) return null;
  return theme.fonts.google || DEFAULT_GOOGLE_FONTS;
}

/** Inline :root overrides — safe color/font strings from our JSON only. */
export function themeCssVariables(theme: ThemeTokens): string {
  const c = theme.colors;
  const f = theme.fonts;
  return [
    ...lookCssVars({
      fonts: { display: f.display, body: f.body, preload: "" },
      colors: c,
      ...(theme.extras ? { extras: theme.extras } : {}),
    }).map(([prop, value]) => `${prop}: ${value};`),
    ...(c.ok ? [`--color-ok: ${c.ok};`] : []),
    ...(c.danger ? [`--color-danger: ${c.danger};`] : []),
    `color-scheme: ${theme.scheme === "dark" ? "dark" : "light"};`,
  ].join("\n  ");
}
