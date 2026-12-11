/** Reglas puras para mostrar los datos del negocio (WhatsApp, horario, estado, dirección). */

export type HoursRow = { day: string; hours: string };

/** Enlace de WhatsApp a partir de lo que venga de los ajustes; null si no es un número válido (8 a 15 dígitos). */
export function whatsappHref(raw: string | undefined): string | null {
  const digits = (raw ?? "").replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 15) return null;
  return `https://wa.me/${digits}`;
}

/** Filas de horario que vale la pena mostrar; [] si solo está el relleno de map-store. */
export function visibleHours(rows: HoursRow[]): HoursRow[] {
  if (
    rows.length === 1 &&
    rows[0].day === "Horario" &&
    rows[0].hours === "Consultar"
  ) {
    return [];
  }
  return rows;
}

export function storeStatus(closedToday: boolean | undefined): {
  open: boolean;
  label: "Abierto hoy" | "Cerrado hoy";
} {
  return closedToday
    ? { open: false, label: "Cerrado hoy" }
    : { open: true, label: "Abierto hoy" };
}

export function hasAddress(addressLine: string): boolean {
  return addressLine.trim().length > 0;
}

/**
 * Calle y resto (ciudad, país) separados en la primera coma, para poner la
 * calle en grande en la portada. Sin coma, todo es la calle.
 */
export function splitAddress(addressLine: string): {
  street: string;
  rest: string;
} {
  const value = addressLine.trim();
  const comma = value.indexOf(",");
  if (comma === -1) return { street: value, rest: "" };
  return {
    street: value.slice(0, comma).trim(),
    rest: value.slice(comma + 1).trim(),
  };
}
