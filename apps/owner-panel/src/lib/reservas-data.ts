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
export const fetchReservations = (
  day?: string,
): Promise<{ day: string; reservations: Reservation[] }> =>
  ownerFetch(
    `/kitchen/reservations${day ? `?day=${encodeURIComponent(day)}` : ""}`,
  );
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
