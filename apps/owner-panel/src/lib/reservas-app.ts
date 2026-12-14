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
  fetchGuestName,
  fetchReservationDays,
  reservationsPath,
  type DayTotals,
  setReservationStatus,
  updateReservation,
  type Reservation,
} from "./reservas-data";
import {
  dayChoice,
  dayStripLabel,
  daySummary,
  monthGrid,
  monthTitle,
  reservationLine,
  shiftDay,
  splitTurns,
  statusChip,
  telHref,
  weekOf,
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
  const empty = byId("re-empty");
  const newBtn = byId<HTMLButtonElement>("re-new");

  // El día lo da el servidor (zona del negocio); el panel solo lo suma y resta para mostrar.
  let today = "";
  let day = "";
  let reservations: Reservation[] = [];
  const totals = new Map<string, DayTotals>(); // personas por día (semana y calendario)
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
    byId("re-day").textContent = day
      ? daySummary(day, today, reservations)
      : "";
    byId("re-month").textContent = day ? monthTitle(day) : "";
    renderWeek();
    const turns = splitTurns(reservations);
    empty.hidden = reservations.length > 0;
    fillTurn("re-lunch", "Comida", turns.comida, turns.comidaPeople);
    fillTurn("re-dinner", "Cena", turns.cena, turns.cenaPeople);
  }

  function fillTurn(
    id: string,
    label: string,
    items: Reservation[],
    people: number,
  ): void {
    byId(id).hidden = items.length === 0;
    byId(`${id}-h`).textContent =
      `${label} · ${people === 1 ? "1 persona" : `${people} personas`}`;
    byId(
      `${id === "re-lunch" ? "re-list-lunch" : "re-list-dinner"}`,
    ).replaceChildren(...items.map(rowFor));
  }

  /** Casilla de un día: letra, número y personas; tocarla abre ese día. */
  function dayCell(d: string, extra: string): HTMLButtonElement {
    const info = dayStripLabel(d, totals.get(d)?.people ?? 0);
    const cell = el(
      "button",
      `flex min-h-14 min-w-0 flex-col items-center justify-center rounded-lg border px-0.5 py-1 ${
        d === day
          ? "border-[var(--color-ink)] bg-[var(--color-panel)] font-semibold"
          : "border-[var(--color-line)]"
      } ${extra}`,
    );
    cell.type = "button";
    cell.setAttribute("aria-label", `${info.number}, ${info.people} personas`);
    cell.append(
      el("span", "t-secondary text-xs", info.weekday),
      el("span", "", info.number),
      el("span", "t-secondary num text-xs", info.people),
    );
    return cell;
  }

  function renderWeek(): void {
    if (!day) return;
    byId("re-week").replaceChildren(
      ...weekOf(day).map((d) => {
        const cell = dayCell(d, "");
        cell.addEventListener("click", () => openDay(d));
        return cell;
      }),
    );
  }

  function rowFor(r: Reservation): HTMLElement {
    const li = el(
      "li",
      `flex flex-col gap-2 px-4 py-3 ${r.status === "cancelada" ? "opacity-60" : ""}`,
    );
    const row = el("div", "flex flex-wrap items-center justify-between gap-3");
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
    const phoneLink = el("a", "underline t-secondary", r.phone);
    phoneLink.href = telHref(r.phone);
    li.append(row, phoneLink);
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
  }

  /** Personas por día de un rango; si falla, la franja se queda como estaba (la lista del día manda). */
  async function loadTotals(from: string, to: string): Promise<void> {
    try {
      const out = await fetchReservationDays(from, to);
      for (let d = from; d <= to; d = shiftDay(d, 1)) totals.delete(d);
      for (const t of out.days) totals.set(t.day, t);
    } catch {
      /* sin red o error: se mantiene lo que había */
    }
    render();
    if (calMonth) renderCal();
  }

  function loadWeek(): void {
    if (!day) return;
    const w = weekOf(day);
    void loadTotals(w[0]!, w[6]!);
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
          if (fresh) {
            bands.setError(null);
            loadWeek();
          }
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

  function openDay(next: string): void {
    if (next === day) return;
    day = next;
    reservations = [];
    openId = null;
    render();
    void load();
  }
  byId("re-prev").addEventListener("click", () => openDay(shiftDay(day, -7)));
  byId("re-next").addEventListener("click", () => openDay(shiftDay(day, 7)));
  byId("re-today").addEventListener("click", () => {
    if (today) openDay(today);
  });

  // ------------------------------------------------------------------ calendario del mes
  const cal = byId<HTMLDialogElement>("re-cal");
  let calMonth: string | null = null;

  function renderCal(): void {
    if (!calMonth) return;
    byId("re-cal-title").textContent = monthTitle(calMonth);
    const cells: HTMLElement[] = ["L", "M", "X", "J", "V", "S", "D"].map((l) =>
      el("span", "t-secondary text-center text-xs", l),
    );
    for (const week of monthGrid(calMonth)) {
      for (const d of week) {
        if (d === null) {
          cells.push(el("span"));
          continue;
        }
        const cell = dayCell(d, "");
        cell.addEventListener("click", () => {
          cal.close();
          openDay(d);
        });
        cells.push(cell);
      }
    }
    byId("re-cal-grid").replaceChildren(...cells);
  }

  function showMonth(month: string): void {
    calMonth = month;
    renderCal();
    const days = monthGrid(month)
      .flat()
      .filter((d): d is string => d !== null);
    void loadTotals(days[0]!, days[days.length - 1]!);
  }

  byId("re-month").addEventListener("click", () => {
    if (!day) return;
    showMonth(day.slice(0, 7));
    cal.showModal();
  });
  byId("re-cal-close").addEventListener("click", () => cal.close());
  cal.addEventListener("close", () => {
    calMonth = null;
  });
  byId("re-cal-prev").addEventListener("click", () => {
    if (calMonth) showMonth(shiftDay(`${calMonth}-01`, -1).slice(0, 7));
  });
  byId("re-cal-next").addEventListener("click", () => {
    if (!calMonth) return;
    const [y, m] = calMonth.split("-").map(Number) as [number, number];
    showMonth(new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 7));
  });

  // ------------------------------------------------------------------ formulario
  const dialog = byId<HTMLDialogElement>("re-dialog");
  const name = byId<HTMLInputElement>("re-name");
  const phone = byId<HTMLInputElement>("re-phone");
  const dayInput = byId<HTMLInputElement>("re-dayinput");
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
    dayInput.value = r?.day ?? day;
    time.value = r?.time ?? "";
    people.value = r ? String(r.people) : "";
    note.value = r?.note ?? "";
    error.hidden = true;
    save.disabled = flags.readOnly;
    dialog.showModal();
  }

  newBtn.addEventListener("click", () => openForm(null));
  byId("re-pick-today").addEventListener("click", () => {
    dayInput.value = dayChoice(today).hoy;
  });
  byId("re-pick-tomorrow").addEventListener("click", () => {
    dayInput.value = dayChoice(today).manana;
  });
  // Cliente que repite: al salir del teléfono, si el nombre está vacío se rellena solo.
  phone.addEventListener("blur", () => {
    const written = phone.value.trim();
    if (name.value.trim() !== "" || written.replace(/\D/g, "").length < 6) {
      return;
    }
    void fetchGuestName(written)
      .then((out) => {
        if (out.name && name.value.trim() === "") name.value = out.name;
      })
      .catch(() => undefined);
  });
  byId("re-close").addEventListener("click", () => dialog.close());
  byId("re-cancel").addEventListener("click", () => dialog.close());
  byId<HTMLFormElement>("re-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const count = Number(people.value.trim());
    if (name.value.trim() === "") return showError("Escribe el nombre.");
    if (!/^\+?\d[\d\s]{4,}$/.test(phone.value.trim())) {
      return showError("Escribe el teléfono con números.");
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dayInput.value)) {
      return showError("Elige el día.");
    }
    if (time.value === "") return showError("Elige la hora.");
    if (!Number.isInteger(count) || count < 1 || count > 50) {
      return showError("Escribe cuántas personas son (de 1 a 50).");
    }
    const body = {
      name: name.value.trim(),
      phone: phone.value.trim(),
      day: dayInput.value,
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
      if (body.day !== day) {
        openDay(body.day); // ver la reserva recién guardada
        return;
      }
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
