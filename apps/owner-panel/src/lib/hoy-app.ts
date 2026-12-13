import { TODAY_PATH, type Today } from "./hoy-data";
import { bigNumbers, type Big } from "./hoy-view";
import {
  applyFailure,
  byId,
  classifyError,
  el,
  initBands,
  loadScreen,
  startAutoRefresh,
  type Flags,
} from "./panel-common";
import { reservationLine, statusChip } from "./reservas-view";

const TONE_TEXT = {
  good: "text-[var(--color-ok)]",
  bad: "text-[var(--color-danger)]",
} as const;

/** Una cifra grande: nombre pequeño y número grande; el color solo en «Gané». */
export function bigCard(big: Big): HTMLElement {
  const card = el("div", "card flex min-w-0 flex-col gap-1");
  card.append(
    el("p", "t-meta", big.label),
    el(
      "p",
      `num break-words text-xl font-semibold leading-snug ${big.tone ? TONE_TEXT[big.tone] : ""}`,
      big.value,
    ),
  );
  return card;
}

/** Pantalla Hoy (portada del restaurante): cifras del día, avisos y reservas de hoy. */
export async function initHoy(): Promise<void> {
  const status = byId("hoy-status");
  const content = byId("hoy-content");
  let data: Today | null = null;
  let currency = "";
  let loaded = false;
  let attempted = false;
  let loading = false;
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
        : "No pudimos cargar el resumen de hoy.";
    if (!data) return;
    byId("hoy-numbers").replaceChildren(
      ...bigNumbers(data.summary, currency).map(bigCard),
    );
    byId("hoy-alerts").replaceChildren(
      ...data.alerts.map((a) => {
        const li = el("li");
        const link = el(
          "a",
          "card flex min-h-14 items-center border-[var(--color-danger)] font-medium break-words",
          a.text,
        );
        link.href = a.href;
        li.append(link);
        return li;
      }),
    );
    byId("hoy-res-empty").hidden = data.reservations.length > 0;
    byId("hoy-res-list").replaceChildren(
      ...data.reservations.map((r) => {
        const li = el(
          "li",
          "flex items-center justify-between gap-3 px-4 py-3",
        );
        li.append(
          el("span", "break-words", reservationLine(r)),
          el("span", "tag", statusChip(r.status).label),
        );
        return li;
      }),
    );
  }

  async function load(): Promise<void> {
    if (loading) return;
    loading = true;
    attempted = true;
    try {
      const allFresh = await loadScreen<[Today]>(
        [TODAY_PATH],
        (me, [today], fresh) => {
          data = today;
          currency = me.tenant.currency;
          byId("hoy-hello").textContent = `Hola, ${me.tenant.name}`;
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
      if (applyFailure(failure, flags, bands).clearData) data = null;
    } finally {
      loading = false;
      render();
    }
  }

  window.addEventListener("offline", () => {
    flags.offline = true;
    render();
  });
  render();
  startAutoRefresh(() => void load());
  await load();
}
