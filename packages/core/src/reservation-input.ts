import { isDay } from "./local-day.js";

/**
 * Datos de una reserva (nombre, teléfono, día, hora, personas, nota) y sus límites. Los usan
 * owner-api (reserva anotada en el panel) y order-worker (reserva desde la web): una sola
 * regla. Límites copiados de la tabla `kitchen_reservations`.
 */

export type ReservationFields = {
  name: string;
  phone: string;
  day: string;
  time: string;
  people: number;
  note: string | null;
};

export type ReservationParse =
  { ok: true; value: ReservationFields } | { ok: false; field: string };

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const PHONE_RE = /^\+?\d{5,19}$/;
const MAX_NAME = 80;
const MAX_NOTE = 200;

export function parseReservationFields(raw: unknown): ReservationParse {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, field: "body" };
  }
  const o = raw as Record<string, unknown>;

  const name = typeof o["name"] === "string" ? o["name"].trim() : "";
  if (name.length < 1 || name.length > MAX_NAME) {
    return { ok: false, field: "name" };
  }
  const phone =
    typeof o["phone"] === "string" ? o["phone"].replace(/\s+/g, "") : "";
  if (!PHONE_RE.test(phone)) return { ok: false, field: "phone" };
  const day = o["day"];
  if (typeof day !== "string" || !isDay(day))
    return { ok: false, field: "day" };
  const time = o["time"];
  if (typeof time !== "string" || !TIME_RE.test(time)) {
    return { ok: false, field: "time" };
  }
  const people = o["people"];
  if (
    typeof people !== "number" ||
    !Number.isInteger(people) ||
    people < 1 ||
    people > 50
  ) {
    return { ok: false, field: "people" };
  }
  let note: string | null = null;
  const rawNote = o["note"];
  if (rawNote !== undefined && rawNote !== null) {
    if (typeof rawNote !== "string") return { ok: false, field: "note" };
    const trimmed = rawNote.trim();
    if (trimmed.length > MAX_NOTE) return { ok: false, field: "note" };
    note = trimmed === "" ? null : trimmed;
  }
  return { ok: true, value: { name, phone, day, time, people, note } };
}
