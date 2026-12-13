import { parseReservationFields } from "@local-saas-engine/core/reservation-input";
import { withTurnstileToken } from "./turnstile-client";

/** Reglas puras del formulario «Reservar» de la web de un restaurante. */

export type ReservationValues = {
  name: string;
  phone: string;
  day: string;
  time: string;
  people: string;
  note: string;
};

export type ReservationField = "name" | "phone" | "day" | "time" | "people";

export type ReservationBuild =
  | { ok: true; payload: Record<string, unknown> }
  | { ok: false; field: ReservationField; error: string };

const FIELD_ERRORS: Record<ReservationField, string> = {
  name: "Escribe tu nombre",
  phone: "Escribe un teléfono con el que te podamos llamar",
  day: "Elige el día",
  time: "Elige la hora",
  people: "Escribe cuántas personas son (de 1 a 50)",
};
const PAST_DAY = "Elige hoy o un día que venga";

/** Texto para el cliente según lo que responde el servidor. */
export const RESERVATION_ERRORS: Record<string, string> = {
  turnstile_failed:
    "No pudimos verificar que eres una persona. Marca la casilla e inténtalo de nuevo.",
  not_found: "Este negocio no recibe reservas por la web. Llámanos.",
  rate_limited: "Demasiados intentos. Espera un minuto e inténtalo de nuevo.",
};
export const RESERVATION_FAILED =
  "No pudimos enviar tu reserva. Inténtalo otra vez o llámanos.";
export const RESERVATION_DONE =
  "¡Listo! El restaurante te confirmará la reserva.";

/** `today` es `YYYY-MM-DD` en el dispositivo del cliente. */
export function buildReservation(
  v: ReservationValues,
  today: string,
  turnstileToken: string | null,
): ReservationBuild {
  const peopleText = v.people.trim();
  const raw = {
    name: v.name,
    phone: v.phone,
    day: v.day,
    time: v.time,
    people: /^\d+$/.test(peopleText) ? Number(peopleText) : Number.NaN,
    note: v.note,
  };
  const parsed = parseReservationFields(raw);
  if (!parsed.ok) {
    const field = (
      parsed.field in FIELD_ERRORS ? parsed.field : "name"
    ) as ReservationField;
    return { ok: false, field, error: FIELD_ERRORS[field] };
  }
  if (parsed.value.day < today) {
    return { ok: false, field: "day", error: PAST_DAY };
  }
  return {
    ok: true,
    payload: withTurnstileToken(
      { ...parsed.value, note: parsed.value.note ?? "" },
      turnstileToken,
    ),
  };
}

/** Dirección de reservas del Worker, sacada de la de pedidos. */
export function reservationUrl(submitUrl: string): string | null {
  const url = submitUrl.trim();
  if (
    !/^https:\/\//i.test(url) &&
    !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/i.test(url)
  ) {
    return null;
  }
  const out = url.replace(/\/orders\/telegram-ops\/?$/, "/reservations");
  return out === url ? null : out;
}

/** Un restaurante tiene «Platos» en su carta; es lo que decide si se muestra «Reservar». */
export function hasDishes(products: { categoria: string }[]): boolean {
  return products.some((p) => p.categoria === "Platos");
}
