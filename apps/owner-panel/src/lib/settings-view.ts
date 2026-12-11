/** Validación y textos de la pantalla Ajustes (mismas reglas que `owner-api/src/settings.ts`). */

export type SettingsValues = {
  nombre_negocio: string;
  mensaje_bienvenida: string;
  horarios: string;
  direccion: string;
  whatsapp: string;
  texto_pago: string;
  /** Foto de portada propia; vacío = la de muestra. */
  portada_url: string;
};

export type SettingsField =
  "tagline" | "hours" | "address" | "whatsapp" | "payment";

const ERRORS: Record<SettingsField, string> = {
  whatsapp:
    "El WhatsApp debe tener solo números, con código de país (por ejemplo 593991234567).",
  tagline: "El lema es muy largo (máximo 200 letras).",
  hours: "El horario es muy largo (máximo 500 letras).",
  address: "La dirección es muy larga (máximo 200 letras).",
  payment: "«Cómo pagar» es muy largo (máximo 200 letras).",
};

export function settingsErrorText(field: SettingsField): string {
  return ERRORS[field];
}

/** Primer campo con problema, o null. */
export function validateSettings(v: SettingsValues): SettingsField | null {
  const phone = v.whatsapp.replace(/[\s+()-]/g, "");
  if (phone !== "" && !/^\d{8,15}$/.test(phone)) return "whatsapp";
  if (v.mensaje_bienvenida.trim().length > 200) return "tagline";
  if (v.horarios.trim().length > 500) return "hours";
  if (v.direccion.trim().length > 200) return "address";
  if (v.texto_pago.trim().length > 200) return "payment";
  return null;
}

/** Aviso tras guardar o quitar la portada. */
export function coverSavedText(): string {
  return "Listo. Se verá en tu tienda cuando pulses Publicar.";
}

/** Explica por qué el nombre de la tienda no se edita en Ajustes. */
export function nameLockedText(): string {
  return "El nombre lo cambia tu agencia. Escríbenos si quieres otro.";
}
