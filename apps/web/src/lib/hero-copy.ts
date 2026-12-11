/** Largo máximo del título de portada: más largo deja de leerse de un vistazo en el móvil. */
const MAX_TITLE = 60;

/**
 * Título corto de la portada a partir del lema de la tienda: su primera parte, hasta la primera
 * coma o punto. El negocio lo cambia escribiendo otro lema; si no sirve, va el nombre.
 */
export function heroTitle(tagline: string, storeName: string): string {
  const first = tagline.split(/[,.;:]/)[0]?.trim() ?? "";
  if (first.length === 0 || first.length > MAX_TITLE) return storeName;
  return `${first}.`;
}

/** Une las dos últimas palabras con un espacio que no se corta: nunca queda una palabra sola abajo. */
export function keepLastWordsTogether(text: string): string {
  return text.replace(/\s+(\S+)\s*$/, " $1");
}

/** Marca partida para un Inicio editorial: primera palabra y el resto («Boutique» / «Aurora»). */
export function splitBrand(name: string): { first: string; rest: string } {
  const [first = "", ...rest] = name.trim().split(/\s+/).filter(Boolean);
  return { first, rest: rest.join(" ") };
}
