export function el<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Falta #${id}`);
  return node as T;
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Only http(s) URLs for href; blocks javascript: and other schemes. */
export function safeHttpUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.toString();
  } catch {
    return null;
  }
}

/**
 * Server error codes with their own text, matched EXACTLY: with a pattern, `invalid_site_url_in_use`
 * would fall into the text of `invalid_site_url` and the person would be told the wrong thing.
 */
const CODE_TEXT = new Map<string, string>([
  [
    "invalid_site_url",
    "La web debe empezar por https y no llevar nada después del dominio, por ejemplo https://mi-tienda.mimbri.com.",
  ],
  [
    "invalid_site_url_in_use",
    "Esa web ya es de otro negocio. Elige otro nombre.",
  ],
  ["invalid_theme_id", "Ese tema no existe. Elige uno de la lista."],
  ["invalid_palette_id", "Esa paleta no existe. Elige una de la lista."],
  ["invalid_font_pair_id", "Esas letras no existen. Elige unas de la lista."],
  [
    "invalid_accent_id",
    "Ese color de detalles no existe. Elige uno de la lista.",
  ],
  ["invalid_photo_quota", "Tope de fotos: un número entero de 0 a 5000."],
  [
    "invalid_owner_name",
    "El nombre del cliente admite hasta 80 letras, sin < ni >.",
  ],
  ["alta_confirm_needs_site", "Primero guarda la dirección web."],
]);

export function errorAmigable(err: unknown): string {
  const raw = err instanceof Error ? err.message : "Error desconocido";
  const own = CODE_TEXT.get(raw);
  if (own !== undefined) return own;
  if (/SERVICE_ROLE|missing or invalid|config_supabase_url/i.test(raw)) {
    return "Falta la clave secreta de Supabase en .env.local (luego: node ops/sync-agency-api-dev-vars.mjs).";
  }
  if (/AGENCY_OPERATOR_USER_ID|config_operator_user_id/i.test(raw)) {
    return "Falta el usuario operador para registrar cobros.";
  }
  if (/config_telegram_bot_username/i.test(raw)) {
    return "Falta el nombre del bot de Telegram en la configuración del servidor (TELEGRAM_BOT_USERNAME).";
  }
  if (/origin_not_allowed/i.test(raw)) {
    return "Origen no permitido para llamar a la API.";
  }
  if (/Failed to fetch|NetworkError|fetch/i.test(raw)) {
    return "No hay conexión con la API. ¿Está en el puerto 8787?";
  }
  if (/duplicate|unique/i.test(raw)) {
    return "Ese código corto ya existe. Elige otro.";
  }
  if (/invalid_paid_at|paid_at in the future/i.test(raw)) {
    return "La fecha del cobro no puede estar más de 2 días en el futuro.";
  }
  if (/invalid_idempotency_key/i.test(raw)) {
    return "No se pudo identificar el cobro. Recarga la página y vuelve a intentarlo.";
  }
  if (/^request_failed$/.test(raw)) {
    return "Ocurrió un error inesperado en el servidor. Inténtalo de nuevo en un momento.";
  }
  return raw;
}

/**
 * Copies `text` and turns the button into «Copiado» for 2 seconds. Throws a readable error when
 * the browser does not let the page copy (for example outside https).
 */
export async function copyWithFeedback(
  button: HTMLButtonElement,
  text: string,
): Promise<void> {
  if (!navigator.clipboard) {
    throw new Error(
      "Este navegador no deja copiar desde aquí. Selecciona el texto y cópialo a mano.",
    );
  }
  await navigator.clipboard.writeText(text);
  const label = button.textContent;
  button.textContent = "Copiado";
  window.setTimeout(() => {
    button.textContent = label;
  }, 2_000);
}

export function fmtDate(value: string | null): string {
  if (!value) return "Sin fecha (demo)";
  try {
    return new Date(value).toLocaleDateString("es", {
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  } catch {
    return value;
  }
}

/** Aviso tras guardar la ficha: si cambió el nombre, dice dónde se ve. */
export function nameSavedText(changed: boolean): string {
  return changed
    ? "Cambios guardados. El nombre nuevo ya sale en el panel y en los avisos; en la tienda, al pulsar «Publicar tienda»."
    : "Cambios guardados";
}
