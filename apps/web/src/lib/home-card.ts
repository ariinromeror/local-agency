/** Textos de la tarjeta del Inicio de Boutique: salen de los datos que la clienta ya escribe en Ajustes. */
import { heroTitle, keepLastWordsTogether } from "./hero-copy";
import { splitAddress, storeStatus } from "./store-info";

/** Titular cuando el lema falta o es muy largo: nunca repite el nombre, que ya está arriba. */
const FALLBACK_TITLE = "Lo nuevo ya está en la tienda.";

export function homeCardCopy(store: {
  name: string;
  tagline: string;
  addressLine: string;
  closedToday?: boolean;
}): { subtitle: string; label: string; title: string } {
  const fromTagline = heroTitle(store.tagline, store.name);
  const title = fromTagline === store.name ? FALLBACK_TITLE : fromTagline;
  return {
    subtitle: splitAddress(store.addressLine).rest,
    label: storeStatus(store.closedToday).label,
    title: keepLastWordsTogether(title),
  };
}
