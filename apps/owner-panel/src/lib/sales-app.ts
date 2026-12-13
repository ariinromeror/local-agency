import {
  applyFailure,
  byId,
  classifyError,
  el,
  initBands,
  startAutoRefresh,
  type Flags,
} from "./panel-common";
import { fetchSales } from "./sales-data";
import { customRangeError, presetRange, type SalesPreset } from "./sales-range";
import {
  NO_SALES_TEXT,
  salesCountText,
  salesDayText,
  type SalesResult,
} from "./sales-view";
import { businessZone, quickMe, type Me } from "./shell";
import { moneyText } from "./orders-view";
import { dayLabel } from "./day-text";

type Mode = SalesPreset | "custom";

/** Pantalla Ventas: total y lista día por día de «Hoy», la semana, el mes o dos fechas. */
export async function initSales(): Promise<void> {
  const customBox = byId("sales-custom");
  const fromInput = byId<HTMLInputElement>("sales-from");
  const toInput = byId<HTMLInputElement>("sales-to");
  const errorText = byId("sales-error");
  const status = byId("sales-status");
  const content = byId("sales-content");
  const rangeText = byId("sales-range");
  const total = byId("sales-total");
  const count = byId("sales-count");
  const empty = byId("sales-empty");
  const days = byId("sales-days");
  const buttons = Array.from(
    document.querySelectorAll<HTMLButtonElement>("[data-preset]"),
  );

  let mode: Mode = "week";
  /** Rango de «Elegir fechas» ya validado. */
  let custom: { from: string; to: string } | null = null;
  let loaded = false;
  let attempted = false;
  let requestId = 0;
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
        : "No pudimos cargar las ventas.";
  }

  function paint(me: Me, result: SalesResult): void {
    rangeText.textContent =
      result.from === result.to
        ? dayLabel(result.from)
        : `${dayLabel(result.from)} al ${dayLabel(result.to)}`;
    total.textContent = moneyText(result.totalMinor, me.tenant.currency);
    count.textContent = salesCountText(result.count);
    empty.hidden = result.days.length > 0;
    empty.textContent = NO_SALES_TEXT;
    days.replaceChildren(
      ...result.days.map((d) => {
        const item = el(
          "li",
          "num px-4 py-3",
          salesDayText(d, me.tenant.currency),
        );
        return item;
      }),
    );
  }

  /** El rango que toca pedir ahora; «Hoy» y los demás se recalculan con la hora del momento. */
  function currentRange(me: Me): { from: string; to: string } | null {
    if (mode === "custom") return custom;
    return presetRange(mode, Date.now(), businessZone(me));
  }

  async function load(): Promise<void> {
    attempted = true;
    const mine = ++requestId;
    try {
      if (navigator.onLine === false) {
        flags.offline = true;
        return;
      }
      const me = await quickMe(loaded, (m) => {
        flags.readOnly = m.readOnly;
        render();
      });
      const range = currentRange(me);
      if (range === null) return;
      const result = await fetchSales(range.from, range.to);
      if (mine !== requestId) return; // llegó otra petición después: esta ya no vale
      paint(me, result);
      flags.offline = false;
      flags.blocked = false;
      flags.readOnly = me.readOnly;
      loaded = true;
      bands.setError(null);
    } catch (err) {
      if (mine !== requestId) return;
      const failure = classifyError(err);
      if (failure.kind === "unauthorized") return;
      applyFailure(failure, flags, bands);
    } finally {
      if (mine === requestId) render();
    }
  }

  function choose(next: Mode): void {
    mode = next;
    for (const b of buttons) {
      b.setAttribute("aria-pressed", String(b.dataset["preset"] === next));
    }
    customBox.hidden = next !== "custom";
    errorText.hidden = true;
    if (next !== "custom") void load();
  }

  for (const b of buttons) {
    b.addEventListener("click", () => choose(b.dataset["preset"] as Mode));
  }
  byId("sales-go").addEventListener("click", () => {
    const problem = customRangeError(fromInput.value, toInput.value);
    errorText.hidden = problem === null;
    errorText.textContent = problem ?? "";
    if (problem !== null) return;
    custom = { from: fromInput.value, to: toInput.value };
    void load();
  });

  window.addEventListener("offline", () => {
    flags.offline = true;
    render();
  });
  render();
  startAutoRefresh(() => void load());
  await load();
}
