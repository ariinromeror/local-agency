import { apiErrorText, OwnerApiError } from "./api";
import {
  applyFailure,
  byId,
  classifyError,
  el,
  initBands,
  loadScreen,
  type Flags,
} from "./panel-common";
import {
  createReservation,
  reservationsPath,
  setReservationStatus,
  updateReservation,
  type Reservation,
} from "./reservas-data";
import {
  dayTitle,
  reservationLine,
  shiftDay,
  statusChip,
  telHref,
} from "./reservas-view";

const TONE_CLASS = {
  ok: "tag tag-ok",
  warn: "tag tag-attention",
  info: "tag",
  off: "tag tag-muted",
} as const;

function saveErrorText(err: unknown): string {
  if (err instanceof OwnerApiError) {
    return err.serverMessage ?? apiErrorText(err.code);
  }
  return apiErrorText("request_failed");
}

/** Pantalla Reservas: lista del día, nueva reserva y cambio de estado. */
export async function initReservas(): Promise<void> {
  const status = byId("re-status");
  const content = byId("re-content");
  const list = byId("re-list");
  const empty = byId("re-empty");
  const newBtn = byId<HTMLButtonElement>("re-new");

  // El día lo da el servidor (zona del negocio); el panel solo lo suma y resta para mostrar.
  let today = "";
  let day = "";
  let reservations: Reservation[] = [];
  let openId: string | null = null;
  let loaded = false;
  let attempted = false;
  const flags: Flags = {
    offline: navigator.onLine === false,
    readOnly: false,
    blocked: false,
  };
  const bands = initBands(() => void load());

  function render(): void {
    bands.setOffline(flags.offline);
    bands.setReadOnly(flags.readOnly && !flags.blocked);
    content.hidden = flags.blocked || !loaded;
    status.hidden = flags.blocked || loaded;
    status.textContent = !attempted
      ? "Cargando…"
      : flags.offline
        ? "Todavía no hay datos que mostrar."
        : "No pudimos cargar tus reservas.";
    newBtn.disabled = flags.readOnly;
    byId("re-day").textContent = day ? dayTitle(day, today) : "";
    empty.hidden = reservations.length > 0;
    list.replaceChildren(
      ...reservations.map((r) => {
        const li = el("li", "flex flex-col gap-2 px-4 py-3");
        const row = el(
          "div",
          "flex flex-wrap items-center justify-between gap-3",
        );
        const edit = el(
          "button",
          "min-h-11 flex-1 text-left font-medium",
          reservationLine(r),
        );
        edit.type = "button";
        edit.addEventListener("click", () => openForm(r));
        const chipInfo = statusChip(r.status);
        const chip = el(
          "button",
          `${TONE_CLASS[chipInfo.tone]} min-h-11 px-2`,
          chipInfo.label,
        );
        chip.type = "button";
        chip.setAttribute("aria-expanded", String(openId === r.id));
        chip.addEventListener("click", () => {
          openId = openId === r.id ? null : r.id;
          render();
        });
        row.append(edit, chip);
        const phone = el("a", "underline t-secondary", r.phone);
        phone.href = telHref(r.phone);
        li.append(row, phone);
        if (r.note) li.append(el("p", "t-secondary", r.note));
        if (openId === r.id) {
          const actions = el("div", "flex flex-wrap gap-2");
          for (const [label, next] of [
            ["Llegó", "llego"],
            ["Confirmar", "confirmada"],
            ["Cancelar", "cancelada"],
          ] as const) {
            const b = el("button", "btn", label);
            b.type = "button";
            b.disabled = flags.readOnly;
            b.addEventListener("click", () => {
              openId = null;
              void act(() => setReservationStatus(r.id, next));
            });
            actions.append(b);
          }
          li.append(actions);
        }
        return li;
      }),
    );
  }

  let provisional = false;

  async function load(): Promise<void> {
    attempted = true;
    const asked = day || undefined;
    try {
      const allFresh = await loadScreen<
        [{ day: string; reservations: Reservation[] }]
      >(
        [reservationsPath(asked)],
        (me, [out], fresh) => {
          // Sin día pedido, lo guardado puede ser de ayer: lo nuevo lo corrige.
          const changed =
            asked === undefined ? day !== "" && !provisional : asked !== day;
          if (changed) return; // ya cambió de día
          provisional = !fresh;
          if (asked === undefined || today === "") today = out.day;
          day = out.day;
          reservations = out.reservations;
          flags.blocked = false;
          flags.readOnly = me.readOnly;
          loaded = true;
          if (fresh) bands.setError(null);
          render();
        },
        loaded,
      );
      flags.offline = !allFresh;
    } catch (err) {
      const failure = classifyError(err);
      if (failure.kind === "unauthorized") return;
      if (applyFailure(failure, flags, bands).clearData) reservations = [];
    } finally {
      render();
    }
  }

  async function act(action: () => Promise<unknown>): Promise<void> {
    try {
      await action();
    } catch (err) {
      const failure = classifyError(err);
      if (failure.kind === "unauthorized") return;
      if (failure.kind === "readonly") flags.readOnly = true;
      bands.setError(saveErrorText(err));
    }
    await load();
  }

  function goTo(step: 1 | -1): void {
    day = shiftDay(day, step);
    reservations = [];
    openId = null;
    render();
    void load();
  }
  byId("re-prev").addEventListener("click", () => goTo(-1));
  byId("re-next").addEventListener("click", () => goTo(1));

  // ------------------------------------------------------------------ formulario
  const dialog = byId<HTMLDialogElement>("re-dialog");
  const name = byId<HTMLInputElement>("re-name");
  const phone = byId<HTMLInputElement>("re-phone");
  const time = byId<HTMLInputElement>("re-time");
  const people = byId<HTMLInputElement>("re-people");
  const note = byId<HTMLInputElement>("re-note");
  const error = byId("re-error");
  const save = byId<HTMLButtonElement>("re-save");
  let editing: Reservation | null = null;

  function showError(text: string): void {
    error.textContent = text;
    error.hidden = false;
  }

  function openForm(r: Reservation | null): void {
    editing = r;
    byId("re-title").textContent = r ? "Editar reserva" : "Nueva reserva";
    name.value = r?.name ?? "";
    phone.value = r?.phone ?? "";
    time.value = r?.time ?? "";
    people.value = r ? String(r.people) : "";
    note.value = r?.note ?? "";
    error.hidden = true;
    save.disabled = flags.readOnly;
    dialog.showModal();
  }

  newBtn.addEventListener("click", () => openForm(null));
  byId("re-close").addEventListener("click", () => dialog.close());
  byId("re-cancel").addEventListener("click", () => dialog.close());
  byId<HTMLFormElement>("re-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const count = Number(people.value.trim());
    if (name.value.trim() === "") return showError("Escribe el nombre.");
    if (!/^\+?\d[\d\s]{4,}$/.test(phone.value.trim())) {
      return showError("Escribe el teléfono con números.");
    }
    if (time.value === "") return showError("Elige la hora.");
    if (!Number.isInteger(count) || count < 1 || count > 50) {
      return showError("Escribe cuántas personas son (de 1 a 50).");
    }
    const body = {
      name: name.value.trim(),
      phone: phone.value.trim(),
      day,
      time: time.value,
      people: count,
      note: note.value.trim() === "" ? null : note.value.trim(),
    };
    const id = editing?.id;
    error.hidden = true;
    void (async () => {
      try {
        await (id ? updateReservation(id, body) : createReservation(body));
      } catch (err) {
        const failure = classifyError(err);
        if (failure.kind === "unauthorized") return;
        if (failure.kind === "readonly") {
          flags.readOnly = true;
          render();
        }
        return showError(saveErrorText(err));
      }
      dialog.close();
      await load();
    })();
  });

  window.addEventListener("offline", () => {
    flags.offline = true;
    render();
  });
  render();
  await load();
}
