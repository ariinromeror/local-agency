/**
 * Vista previa de la tienda dentro del CRM: la tienda real, construida en «modo vista previa» y
 * alojada aparte, que lee la elección de paleta, letras y acento desde la dirección.
 * Solo se aceptan ids de las listas cerradas: nunca CSS ni colores libres.
 */
import {
  isKnownAccent,
  isKnownFontPair,
  isKnownPalette,
  type LookIds,
} from "./store-looks.js";

export const STORE_PREVIEW_ORIGIN = "https://vista-previa-tiendas.pages.dev";

export type PreviewScreen = "inicio" | "catalogo" | "pedido";

export const PREVIEW_PATHS: Record<PreviewScreen, string> = {
  inicio: "/",
  catalogo: "/catalogo/",
  pedido: "/checkout/",
};

/** Ids conocidos desde la dirección (con o sin «?»); lo demás se ignora. */
export function parsePreviewParams(search: string): LookIds {
  const params = new URLSearchParams(search);
  const out: LookIds = {};
  const palette = params.get("paleta");
  const font = params.get("letras");
  const accent = params.get("acento");
  if (palette !== null && isKnownPalette(palette)) out.palette_id = palette;
  if (font !== null && isKnownFontPair(font)) out.font_pair_id = font;
  if (accent !== null && isKnownAccent(accent)) out.accent_override = accent;
  return out;
}

/** «?paleta=…&letras=…&acento=…» sin claves vacías; «» si no hay nada. */
export function previewQuery(ids: LookIds): string {
  const params = new URLSearchParams();
  if (ids.palette_id) params.set("paleta", ids.palette_id);
  if (ids.font_pair_id) params.set("letras", ids.font_pair_id);
  if (ids.accent_override) params.set("acento", ids.accent_override);
  const text = params.toString();
  return text ? `?${text}` : "";
}

export function previewUrl(screen: PreviewScreen, ids: LookIds): string {
  return `${STORE_PREVIEW_ORIGIN}${PREVIEW_PATHS[screen]}${previewQuery(ids)}`;
}
