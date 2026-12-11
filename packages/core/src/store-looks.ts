/**
 * Lista cerrada de paletas, pares de letras y acentos que la agencia puede elegir
 * por tienda Boutique. Todo lo que no esté aquí se rechaza o se ignora.
 */

type LookColors = {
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
};

export type Palette = {
  id: string;
  label: string;
  colors: LookColors;
  decor: string;
  photo: string;
  sale: string;
};

export type FontPair = {
  id: string;
  label: string;
  display: string;
  body: string;
  preload: string;
};

export type Accent = {
  id: string;
  label: string;
  accent: string;
  accentText: string;
};

export type LookIds = {
  palette_id?: string | null;
  font_pair_id?: string | null;
  accent_override?: string | null;
};

export type ResolvedLook = {
  colors?: LookColors;
  extras?: { decor: string; photo: string; sale: string };
  fonts?: { display: string; body: string; preload: string };
};

/** `onDarkSoft` es siempre `onDark` al 78 % de opacidad. */
function palette(
  id: string,
  label: string,
  c: Omit<LookColors, "onDarkSoft">,
  extras: { decor: string; photo: string; sale: string },
): Palette {
  const n = Number.parseInt(c.onDark.slice(1), 16);
  const onDarkSoft = `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},0.78)`;
  return { id, label, colors: { ...c, onDarkSoft }, ...extras };
}

export const PALETTES: readonly Palette[] = [
  // Igual a packages/templates/themes/soft-beauty.json.
  palette(
    "marfil-cafe",
    "Marfil y café",
    {
      ink: "#302a27",
      inkSoft: "#5e4f47",
      surface: "#efe7dd",
      canvas: "#f7f3ed",
      line: "#d6c9bc",
      accent: "#76594d",
      accentText: "#f7f3ed",
      dark: "#302a27",
      onDark: "#f7f3ed",
    },
    { decor: "#a77f76", photo: "#e6dbcf", sale: "#8f4a3b" },
  ),
  palette(
    "terracota-rosa",
    "Terracota y rosa",
    {
      ink: "#3a2420",
      inkSoft: "#6b4a42",
      surface: "#f3e4de",
      canvas: "#fbf4f1",
      line: "#e2cdc5",
      accent: "#9a4c38",
      accentText: "#fffaf7",
      dark: "#3a2420",
      onDark: "#fbf4f1",
    },
    { decor: "#d9a6a0", photo: "#f0dcd5", sale: "#8e3b2a" },
  ),
  palette(
    "salvia",
    "Salvia",
    {
      ink: "#26302a",
      inkSoft: "#4c5a50",
      surface: "#e6eadf",
      canvas: "#f4f5ef",
      line: "#cdd5c6",
      accent: "#4a6552",
      accentText: "#f4f5ef",
      dark: "#26302a",
      onDark: "#f4f5ef",
    },
    { decor: "#9db3a0", photo: "#dde3d6", sale: "#8a4334" },
  ),
  palette(
    "lavanda",
    "Lavanda",
    {
      ink: "#2c2638",
      inkSoft: "#574e68",
      surface: "#ebe6f2",
      canvas: "#f6f4f9",
      line: "#d6cfe2",
      accent: "#64507a",
      accentText: "#f6f4f9",
      dark: "#2c2638",
      onDark: "#f6f4f9",
    },
    { decor: "#b8a7cc", photo: "#e2dbeb", sale: "#8a3b55" },
  ),
  palette(
    "arena-negro",
    "Arena y negro",
    {
      ink: "#1f1d1a",
      inkSoft: "#4f4a43",
      surface: "#ebe5da",
      canvas: "#f5f2ec",
      line: "#d9d1c4",
      accent: "#1f1d1a",
      accentText: "#f5f2ec",
      dark: "#1f1d1a",
      onDark: "#f5f2ec",
    },
    { decor: "#c9b99f", photo: "#e3dccf", sale: "#8f3b2b" },
  ),
  palette(
    "azul-niebla",
    "Azul niebla",
    {
      ink: "#1f2a36",
      inkSoft: "#4a5868",
      surface: "#e4e9ee",
      canvas: "#f3f5f7",
      line: "#cdd6df",
      accent: "#375673",
      accentText: "#f3f5f7",
      dark: "#1f2a36",
      onDark: "#f3f5f7",
    },
    { decor: "#a3b6c8", photo: "#dbe2e9", sale: "#8e3a2c" },
  ),
];

export const FONT_PAIRS: readonly FontPair[] = [
  {
    id: "elegante",
    label: "Elegante",
    display: '"Instrument Serif", "Iowan Old Style", Georgia, serif',
    body: '"Jost", "Avenir Next", "Segoe UI", system-ui, sans-serif',
    preload: "/fonts/boutique/jost.woff2",
  },
  {
    id: "moderna",
    label: "Moderna",
    display: '"DM Serif Display", Georgia, serif',
    body: '"DM Sans", "Segoe UI", system-ui, sans-serif',
    preload: "/fonts/looks/dm-sans.woff2",
  },
  {
    id: "clasica",
    label: "Clásica",
    display: '"Playfair Display", Georgia, serif',
    body: '"Nunito Sans", "Segoe UI", system-ui, sans-serif',
    preload: "/fonts/looks/nunito-sans.woff2",
  },
];

export const ACCENTS: readonly Accent[] = [
  { id: "cafe", label: "Café", accent: "#76594d", accentText: "#ffffff" },
  {
    id: "terracota",
    label: "Terracota",
    accent: "#9a4c38",
    accentText: "#ffffff",
  },
  { id: "salvia", label: "Salvia", accent: "#4a6552", accentText: "#ffffff" },
  { id: "ciruela", label: "Ciruela", accent: "#64507a", accentText: "#ffffff" },
  { id: "azul", label: "Azul", accent: "#375673", accentText: "#ffffff" },
  { id: "negro", label: "Negro", accent: "#1f1d1a", accentText: "#ffffff" },
];

/** Temas que aceptan paleta, letra y acento (hoy solo Boutique). */
export const THEMES_WITH_LOOKS: readonly string[] = ["soft-beauty"];

export function supportsLooks(themeId: string): boolean {
  return THEMES_WITH_LOOKS.includes(themeId);
}

export function isKnownPalette(id: string): boolean {
  return PALETTES.some((p) => p.id === id);
}

export function isKnownFontPair(id: string): boolean {
  return FONT_PAIRS.some((f) => f.id === id);
}

export function isKnownAccent(id: string): boolean {
  return ACCENTS.some((a) => a.id === id);
}

/** Devuelve lo que la tienda pisa del tema; `{}` si nada aplica. */
export function resolveLook(themeId: string, ids: LookIds): ResolvedLook {
  if (!supportsLooks(themeId)) return {};
  const out: ResolvedLook = {};
  const pal = PALETTES.find((p) => p.id === ids.palette_id);
  const accent = ACCENTS.find((a) => a.id === ids.accent_override);
  if (pal) {
    out.colors = { ...pal.colors };
    out.extras = { decor: pal.decor, photo: pal.photo, sale: pal.sale };
  }
  if (accent) {
    // Sin paleta elegida, el acento parte de la paleta base (Marfil y café).
    const base = out.colors ?? { ...PALETTES[0]!.colors };
    out.colors = {
      ...base,
      accent: accent.accent,
      accentText: accent.accentText,
    };
  }
  const font = FONT_PAIRS.find((f) => f.id === ids.font_pair_id);
  if (font) {
    out.fonts = {
      display: font.display,
      body: font.body,
      preload: font.preload,
    };
  }
  return out;
}

/**
 * Las variables CSS que un look cambia, con los mismos nombres que usa la tienda
 * (letras, colores, adornos). `[]` si el look no trae nada.
 */
export function lookCssVars(look: ResolvedLook): [string, string][] {
  const out: [string, string][] = [];
  if (look.fonts) {
    out.push(["--font-display", look.fonts.display]);
    out.push(["--font-body", look.fonts.body]);
  }
  if (look.colors) {
    const c = look.colors;
    out.push(
      ["--color-ink", c.ink],
      ["--color-ink-soft", c.inkSoft],
      ["--color-canvas", c.canvas],
      ["--color-surface", c.surface],
      ["--color-line", c.line],
      ["--color-accent", c.accent],
      ["--color-accent-text", c.accentText],
      ["--color-dark", c.dark],
      ["--color-on-dark", c.onDark],
      ["--color-on-dark-soft", c.onDarkSoft],
    );
  }
  if (look.extras) {
    out.push(
      ["--look-decor", look.extras.decor],
      ["--look-photo", look.extras.photo],
      ["--look-sale", look.extras.sale],
    );
  }
  return out;
}
