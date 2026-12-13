/** Catalog mirrored from packages/templates/manifest.json (Worker-safe, no FS). */

export type BookingMode = "order" | "appointment" | "hybrid" | "async_request";

export type VerticalMeta = {
  id: string;
  label: string;
  bookingMode: BookingMode;
  suggestedThemes: string[];
  nicheId: string;
};

const VERTICALS: VerticalMeta[] = [
  {
    id: "panaderia",
    label: "Panadería / pastelería",
    bookingMode: "order",
    suggestedThemes: ["warm-bakery", "apple-light"],
    nicheId: "food",
  },
  {
    id: "cafe",
    label: "Café / cafetería",
    bookingMode: "hybrid",
    suggestedThemes: ["warm-bakery", "apple-light"],
    nicheId: "food",
  },
  {
    id: "dark_kitchen",
    label: "Cocina / comida para llevar",
    bookingMode: "order",
    suggestedThemes: ["warm-bakery", "apple-light"],
    nicheId: "food",
  },
  {
    id: "heladeria",
    label: "Heladería",
    bookingMode: "order",
    suggestedThemes: ["apple-light", "warm-bakery"],
    nicheId: "food",
  },
  {
    id: "restaurante",
    label: "Restaurante",
    bookingMode: "order",
    suggestedThemes: ["warm-bakery", "apple-light"],
    nicheId: "food",
  },
  {
    id: "tienda_online",
    label: "Tienda de productos",
    bookingMode: "order",
    suggestedThemes: ["apple-light", "urban-minimal"],
    nicheId: "retail",
  },
  {
    id: "boutique_ropa",
    label: "Ropa / boutique",
    bookingMode: "order",
    suggestedThemes: ["apple-light", "urban-minimal"],
    nicheId: "retail",
  },
  {
    id: "floristeria",
    label: "Floristería / regalos",
    bookingMode: "order",
    suggestedThemes: ["apple-light", "warm-bakery"],
    nicheId: "retail",
  },
  {
    id: "ferreteria",
    label: "Ferretería / materiales",
    bookingMode: "order",
    suggestedThemes: ["urban-minimal", "night-service"],
    nicheId: "retail",
  },
  {
    id: "peluqueria",
    label: "Peluquería",
    bookingMode: "appointment",
    suggestedThemes: ["soft-beauty", "apple-light"],
    nicheId: "beauty",
  },
  {
    id: "barberia",
    label: "Barbería",
    bookingMode: "appointment",
    suggestedThemes: ["urban-minimal", "apple-light"],
    nicheId: "beauty",
  },
  {
    id: "nails",
    label: "Nails / uñas",
    bookingMode: "appointment",
    suggestedThemes: ["soft-beauty", "apple-light"],
    nicheId: "beauty",
  },
  {
    id: "spa_lite",
    label: "Spa / bienestar (sin ficha médica)",
    bookingMode: "appointment",
    suggestedThemes: ["soft-beauty", "apple-light"],
    nicheId: "beauty",
  },
  {
    id: "cosmetica",
    label: "Cosmética / belleza de producto",
    bookingMode: "order",
    suggestedThemes: ["soft-beauty", "apple-light"],
    nicheId: "cosmetics_retail",
  },
  {
    id: "servicios_locales",
    label: "Otros servicios con cita",
    bookingMode: "appointment",
    suggestedThemes: ["apple-light"],
    nicheId: "services",
  },
  {
    id: "taller_mecanico",
    label: "Taller mecánico (solicitud async)",
    bookingMode: "async_request",
    suggestedThemes: ["night-service", "urban-minimal"],
    nicheId: "services",
  },
  {
    id: "lavadero",
    label: "Lavadero de autos",
    bookingMode: "appointment",
    suggestedThemes: ["night-service", "apple-light"],
    nicheId: "services",
  },
];

export const NICHES = [
  { id: "food", label: "Comida / bebida" },
  { id: "retail", label: "Tienda / productos" },
  { id: "beauty", label: "Belleza / bienestar" },
  { id: "cosmetics_retail", label: "Cosmética (producto)" },
  { id: "services", label: "Servicios / taller" },
] as const;

export const THEMES = [
  { id: "apple-light", label: "Apple claro" },
  { id: "warm-bakery", label: "Acento cálido" },
  { id: "night-service", label: "Servicio serio" },
  { id: "soft-beauty", label: "Boutique" },
  { id: "urban-minimal", label: "Urbano minimal" },
] as const;

/** Tema con el que se publica una tienda que no eligió ninguno. */
export const DEFAULT_THEME_ID = "apple-light";

export function listVerticalCatalog(): {
  niches: typeof NICHES;
  verticals: VerticalMeta[];
  themes: typeof THEMES;
  bookingModes: BookingMode[];
} {
  return {
    niches: NICHES,
    verticals: VERTICALS,
    themes: THEMES,
    bookingModes: ["order", "appointment", "hybrid", "async_request"],
  };
}

export function bookingModeForTemplate(
  templateId: string | undefined,
): BookingMode {
  if (!templateId) return "order";
  const found = VERTICALS.find((v) => v.id === templateId);
  return found?.bookingMode ?? "order";
}

export function isKnownTemplate(templateId: string): boolean {
  return VERTICALS.some((v) => v.id === templateId);
}

export function isKnownTheme(themeId: string): boolean {
  return THEMES.some((t) => t.id === themeId);
}
