import { currentMonth, monthTitle, shiftMonth } from "./gastos-calc";
import type { Summary } from "./hoy-data";
import { bigCard } from "./hoy-app";
import {
  applyFailure,
  byId,
  classifyError,
  initBands,
  loadScreen,
  type Flags,
} from "./panel-common";
import { monthPath, type MonthSummary } from "./resumen-data";
import { boughtText, monthNumbers } from "./resumen-view";

/** Pantalla Resumen del mes: Vendí, Gasté y Gané; «Compré» aparte y pequeño. */
export async function initResumen(): Promise<void> {
  const status = byId("re-status");
  const content = byId("re-content");
  let month = currentMonth(new Date());
  let summary: Summary | null = null;
  let currency = "";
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
        : "No pudimos cargar el resumen.";
    byId("re-month").textContent = monthTitle(month);
    byId("re-numbers").replaceChildren(
      ...(summary ? monthNumbers(summary, currency) : []).map(bigCard),
    );
    byId("re-bought").textContent = summary
      ? boughtText(summary, currency)
      : "";
  }

  async function load(): Promise<void> {
    attempted = true;
    const asked = month;
    try {
      const allFresh = await loadScreen<[MonthSummary]>(
        [monthPath(asked)],
        (me, [out], fresh) => {
          if (asked !== month) return; // el dueño ya cambió de mes
          summary = out.summary;
          currency = me.tenant.currency;
          flags.blocked = false;
          flags.readOnly = me.readOnly;
          loaded = true;
          if (fresh) bands.setError(null);
          render();
        },
        loaded,
      );
      if (asked !== month) return;
      flags.offline = !allFresh;
    } catch (err) {
      const failure = classifyError(err);
      if (failure.kind === "unauthorized") return;
      if (applyFailure(failure, flags, bands).clearData) summary = null;
    } finally {
      render();
    }
  }

  function go(step: 1 | -1): void {
    month = shiftMonth(month, step);
    summary = null;
    render();
    void load();
  }
  byId("re-prev").addEventListener("click", () => go(-1));
  byId("re-next").addEventListener("click", () => go(1));
  window.addEventListener("offline", () => {
    flags.offline = true;
    render();
  });
  render();
  await load();
}
