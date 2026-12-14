import { ownerFetch } from "./api";

export type Reservation = {
  id: string;
  name: string;
  phone: string;
  day: string;
  time: string;
  people: number;
  status: string;
  note: string | null;
  source: string;
};
export type ReservationBody = {
  name: string;
  phone: string;
  day: string;
  time: string;
  people: number;
  note: string | null;
};

const send = (method: string, body?: unknown): RequestInit => ({
  method,
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

/** Sin `day`, el servidor da el día de hoy del negocio. */
export const reservationsPath = (day?: string): string =>
  `/kitchen/reservations${day ? `?day=${encodeURIComponent(day)}` : ""}`;
export type DayTotals = { day: string; reservations: number; people: number };
const reservationDaysPath = (from: string, to: string): string =>
  `/kitchen/reservations/days?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
export const fetchReservationDays = (
  from: string,
  to: string,
): Promise<{ today: string; days: DayTotals[] }> =>
  ownerFetch(reservationDaysPath(from, to));
export const fetchGuestName = (
  phone: string,
): Promise<{ name: string | null }> =>
  ownerFetch(`/kitchen/reservations/guest?phone=${encodeURIComponent(phone)}`);
export const createReservation = (
  b: ReservationBody,
): Promise<{ id: string }> =>
  ownerFetch("/kitchen/reservations", send("POST", b));
export const updateReservation = (
  id: string,
  b: ReservationBody,
): Promise<{ id: string }> =>
  ownerFetch(`/kitchen/reservations/${encodeURIComponent(id)}`, send("PUT", b));
export const setReservationStatus = (
  id: string,
  status: string,
): Promise<{ id: string }> =>
  ownerFetch(
    `/kitchen/reservations/${encodeURIComponent(id)}/status`,
    send("PUT", { status }),
  );
