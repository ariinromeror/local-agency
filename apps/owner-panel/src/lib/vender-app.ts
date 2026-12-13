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
import { DISHES_PATH, type Dish } from "./platos-data";
import { signedMoney } from "./platos-calc";
import { createVenderFlow } from "./vender-flow";
import {
  SALES_TODAY_PATH,
  sellDish,
  undoSale,
  type SalesToday,
} from "./vender-data";

const UNDO_MS = 8000;

function errorText(err: unknown): string {
  if (err instanceof OwnerApiError) {
    return err.serverMessage ?? apiErrorText(err.code);
  }
  return apiErrorText("request_failed");
}

/** Pantalla Vender: un botón grande por plato; un toque = vendido, con «Deshacer» unos segundos. */
export async function initVender(): Promise<void> {
  const status = byId("ve-status");
  const content = byId("ve-content");
  const grid = byId("ve-grid");
  const toast = byId("ve-toast");
  const error = byId("ve-error");

  let dishes: Dish[] = [];
  let currency = "";
  let loaded = false;
  let attempted = false;
  let busy = false;
  let flow = createVenderFlow({ sell: sellDish, undo: undoSale }, {});
  let toastText = "";
  let toastTimer: number | undefined;
  const flags: Flags = {
    offline: navigator.onLine === false,
    readOnly: false,
    blocked: false,
  };
  const bands = initBands(() => void load());

  function hideToast(): void {
    window.clearTimeout(toastTimer);
    flow.clearLast();
    toastText = "";
    render();
  }

  function render(): void {
    bands.setOffline(flags.offline);
    bands.setReadOnly(flags.readOnly && !flags.blocked);
    content.hidden = flags.blocked || !loaded;
    status.hidden = flags.blocked || loaded;
    status.textContent = !attempted
      ? "Cargando…"
      : flags.offline
        ? "Todavía no hay datos que mostrar."
        : "No pudimos cargar tus platos.";
    byId("ve-empty").hidden = dishes.length > 0;
    const counts = flow.counts();
    grid.replaceChildren(
      ...dishes.map((d) => {
        const b = el(
          "button",
          "btn flex min-h-24 flex-col items-center justify-center gap-1 p-3 text-center",
        );
        b.type = "button";
        b.disabled = flags.readOnly || busy;
        b.append(
          el("span", "text-lg font-medium", d.name),
          el("span", "t-secondary", signedMoney(d.salePriceMinor, currency)),
        );
        const n = counts[d.id] ?? 0;
        if (n > 0) b.append(el("span", "tag tag-ok", `Hoy: ${n}`));
        b.addEventListener("click", () => void tap(d));
        return b;
      }),
    );
    toast.hidden = toastText === "";
    byId("ve-toast-text").textContent = toastText;
  }

  async function load(): Promise<void> {
    attempted = true;
    try {
      const allFresh = await loadScreen<[{ dishes: Dish[] }, SalesToday]>(
        [DISHES_PATH, SALES_TODAY_PATH],
        (me, [list, today], fresh) => {
          currency = me.tenant.currency;
          dishes = list.dishes;
          if (!busy && toastText === "") {
            flow = createVenderFlow(
              { sell: sellDish, undo: undoSale },
              today.counts,
            );
          }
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
      if (applyFailure(failure, flags, bands).clearData) dishes = [];
    } finally {
      render();
    }
  }

  function fail(err: unknown): void {
    const failure = classifyError(err);
    if (failure.kind === "unauthorized") return;
    if (failure.kind === "readonly") flags.readOnly = true;
    error.textContent = errorText(err);
    error.hidden = false;
  }

  async function tap(dish: Dish): Promise<void> {
    if (busy) return;
    busy = true;
    error.hidden = true;
    try {
      const out = await flow.tap(dish);
      toastText = out.toast;
      window.clearTimeout(toastTimer);
      toastTimer = window.setTimeout(hideToast, UNDO_MS);
    } catch (err) {
      fail(err);
    } finally {
      busy = false;
      render();
    }
  }

  byId("ve-undo").addEventListener("click", () => {
    void (async () => {
      try {
        await flow.undoLast();
        window.clearTimeout(toastTimer);
        toastText = "";
        error.hidden = true;
      } catch (err) {
        fail(err);
      }
      render();
    })();
  });

  window.addEventListener("offline", () => {
    flags.offline = true;
    render();
  });
  render();
  await load();
}
