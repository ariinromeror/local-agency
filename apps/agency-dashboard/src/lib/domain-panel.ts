import { publishErrorMessage } from "./publish-view";

const MAX_LABEL = 58;

function slugify(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_LABEL)
    .replace(/-+$/g, "");
}

/** Etiqueta sugerida: la de la dirección actual (pages.dev o mimbri.com) o, si no hay, el nombre. */
export function suggestLabel(
  siteUrl: string | null,
  name?: string | null,
): string {
  if (siteUrl) {
    try {
      const first = new URL(siteUrl).hostname.split(".")[0] ?? "";
      const fromUrl = slugify(first);
      if (fromUrl) return fromUrl;
    } catch {
      /* dirección rara: se usa el nombre */
    }
  }
  return name ? slugify(name) : "";
}

export function isMimbriUrl(siteUrl: string | null): boolean {
  if (!siteUrl) return false;
  try {
    return new URL(siteUrl).hostname.endsWith(".mimbri.com");
  } catch {
    return false;
  }
}

export function domainButtonLabel(siteUrl: string | null): string {
  return isMimbriUrl(siteUrl) ? "Cambiar dirección" : "Poner dirección";
}

const DOMAIN_ERRORS: Record<string, string> = {
  domain_taken: "Esa dirección ya la usa otro negocio. Prueba otra.",
  reserved_domain_label: "Esa dirección está reservada. Prueba otra.",
  invalid_domain_label: "Usa solo letras, números y guiones (de 2 a 58).",
};

/** Texto para un código de error de «Poner dirección»; null si no es uno de los suyos. */
export function domainErrorText(code: string): string | null {
  return DOMAIN_ERRORS[code] ?? null;
}

/** Texto para el error que lanzó la llamada (el mensaje trae el código). */
export function domainErrorFromError(err: unknown): string | null {
  if (!(err instanceof Error)) return null;
  const hit = Object.keys(DOMAIN_ERRORS).find((c) => err.message.includes(c));
  return hit ? (DOMAIN_ERRORS[hit] ?? null) : null;
}

/** Mensaje tras guardar. Si `publishError` viene, la dirección quedó guardada pero no se publicó. */
export function domainDoneText(
  siteUrl: string,
  publishError?: string | null,
): string {
  if (!publishError) {
    return `Listo. La tienda se está publicando en ${siteUrl} (tarda unos minutos).`;
  }
  const reason = publishErrorMessage(new Error(publishError));
  return reason
    ? `Dirección guardada: ${siteUrl}. Aún no se publicó: ${reason}.`
    : `Dirección guardada: ${siteUrl}. Aún no se publicó (${publishError}). Pulsa Publicar tienda cuando esté listo.`;
}
