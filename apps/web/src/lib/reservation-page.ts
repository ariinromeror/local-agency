import {
  buildReservation,
  RESERVATION_DONE,
  RESERVATION_ERRORS,
  RESERVATION_FAILED,
  reservationUrl,
  type ReservationField,
} from "./reservation-form";
import { TURNSTILE_SCRIPT_URL } from "./turnstile-client";

/** Pantalla «Reservar mesa»: lee el formulario, lo manda al Worker y avisa del resultado. */

const form = document.getElementById("reservar-form") as HTMLFormElement | null;
if (form) {
  const el = <T extends HTMLElement>(id: string) =>
    document.getElementById(id) as T;
  const fields: Record<ReservationField, HTMLInputElement> = {
    name: el("rv-name"),
    phone: el("rv-phone"),
    day: el("rv-day"),
    time: el("rv-time"),
    people: el("rv-people"),
  };
  const note = el<HTMLInputElement>("rv-note");
  const errorEl = el("rv-error");
  const doneEl = el("rv-done");
  const submit = el<HTMLButtonElement>("rv-submit");

  const pad = (n: number) => String(n).padStart(2, "0");
  const now = new Date();
  const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  fields.day.min = today;

  // Turnstile (antirrobot): solo si el build trae PUBLIC_TURNSTILE_SITE_KEY.
  type TurnstileApi = {
    render: (
      box: HTMLElement,
      opts: {
        sitekey: string;
        callback: (token: string) => void;
        "expired-callback": () => void;
        "error-callback": () => void;
      },
    ) => string;
    reset: (id?: string) => void;
  };
  const api = () =>
    (window as unknown as { turnstile?: TurnstileApi }).turnstile;
  const box = document.getElementById("turnstile-box");
  let token: string | null = null;
  let widget: string | undefined;
  if (box?.dataset["sitekey"]) {
    const sitekey = box.dataset["sitekey"];
    const script = document.createElement("script");
    script.src = TURNSTILE_SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      widget = api()?.render(box, {
        sitekey,
        callback: (t) => (token = t),
        "expired-callback": () => (token = null),
        "error-callback": () => (token = null),
      });
    };
    document.head.appendChild(script);
  }

  const showError = (message: string) => {
    errorEl.textContent = message;
    errorEl.classList.remove("hidden");
  };

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    errorEl.classList.add("hidden");
    const built = buildReservation(
      {
        name: fields.name.value,
        phone: fields.phone.value,
        day: fields.day.value,
        time: fields.time.value,
        people: fields.people.value,
        note: note.value,
      },
      today,
      token,
    );
    if (!built.ok) {
      showError(built.error);
      fields[built.field].focus();
      return;
    }
    const url = reservationUrl(
      String(import.meta.env.PUBLIC_ORDER_SUBMIT_URL ?? ""),
    );
    if (!url) {
      showError(RESERVATION_FAILED);
      return;
    }
    submit.disabled = true;
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(built.payload),
      });
      if (res.status === 201) {
        form.classList.add("hidden");
        doneEl.textContent = RESERVATION_DONE;
        doneEl.classList.remove("hidden");
        return;
      }
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      showError(RESERVATION_ERRORS[body.error ?? ""] ?? RESERVATION_FAILED);
    } catch {
      showError(RESERVATION_FAILED);
    }
    token = null;
    if (widget !== undefined) api()?.reset(widget);
    submit.disabled = false;
  });
}
