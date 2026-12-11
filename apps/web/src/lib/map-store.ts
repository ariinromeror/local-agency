/**
 * Pure mapping from the store settings clave/valor object to the store's
 * public StoreInfo shape. Extracted from scripts/fetch-catalog.mjs so it is
 * unit-testable (that script is a thin I/O wrapper around this).
 */

type StoreHoursRow = { day: string; hours: string };

export type MappedStore = {
  name: string;
  tagline: string;
  hours: StoreHoursRow[];
  addressLine: string;
  mapsUrl?: string;
  closedToday?: boolean;
  /** From Config `whatsapp` — business WhatsApp digits, no "+". */
  whatsapp?: string;
  /** From Config `texto_pago` — short payment instructions shown at checkout. */
  textoPago?: string;
  /** Portada propia de la dueña (URL https de su bucket); sin ella se usa la del tema. */
  coverPhoto?: string;
};

export type StoreSettingsValues = Partial<
  Record<
    | "nombre_negocio"
    | "mensaje_bienvenida"
    | "horarios"
    | "direccion"
    | "maps_url"
    | "closed_today"
    | "whatsapp"
    | "texto_pago"
    | "portada_url",
    string
  >
>;

function parseHours(horarios: string | undefined): StoreHoursRow[] {
  const lines = String(horarios ?? "")
    .split(/\n|;/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (lines.length === 0) {
    return [{ day: "Horario", hours: "Consultar" }];
  }
  return lines.map((line) => {
    const m = line.match(/^(.+?)\s*[–—:-]\s*(.+)$/);
    if (m) {
      return { day: m[1].trim(), hours: m[2].trim() };
    }
    return { day: line, hours: "" };
  });
}

function isClosedFlag(raw: string | undefined): boolean {
  const v = String(raw ?? "")
    .trim()
    .toLowerCase();
  return ["si", "sí", "true", "1"].includes(v);
}

export function mapStore(config: StoreSettingsValues | null): MappedStore {
  if (!config) {
    return {
      name: "Negocio",
      tagline: "Catálogo actualizado.",
      hours: [{ day: "Horario", hours: "Consultar" }],
      addressLine: "",
    };
  }
  const store: MappedStore = {
    name: config.nombre_negocio ?? "",
    tagline: config.mensaje_bienvenida ?? "",
    hours: parseHours(config.horarios),
    addressLine: config.direccion ?? "",
  };
  if (
    typeof config.maps_url === "string" &&
    config.maps_url.startsWith("https://")
  ) {
    store.mapsUrl = config.maps_url;
  }
  if (isClosedFlag(config.closed_today)) {
    store.closedToday = true;
  }
  if (typeof config.whatsapp === "string" && config.whatsapp !== "") {
    store.whatsapp = config.whatsapp;
  }
  if (typeof config.texto_pago === "string" && config.texto_pago !== "") {
    store.textoPago = config.texto_pago;
  }
  if (
    typeof config.portada_url === "string" &&
    config.portada_url.startsWith("https://")
  ) {
    store.coverPhoto = config.portada_url;
  }
  return store;
}
