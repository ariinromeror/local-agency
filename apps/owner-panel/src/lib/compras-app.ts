import { apiErrorText, OwnerApiError } from "./api";
import { savePurchase, STOCK_PATH, type StockItem } from "./compras-data";
import { purchaseBody, stockLine } from "./compras-view";
import {
  applyFailure,
  byId,
  classifyError,
  el,
  initBands,
  loadScreen,
  type Flags,
} from "./panel-common";
import { quantityUnits, type QuantityUnit } from "./platos-calc";

function errorText(err: unknown): string {
  if (err instanceof OwnerApiError) {
    return err.serverMessage ?? apiErrorText(err.code);
  }
  return apiErrorText("request_failed");
}

/** Pantalla Compras: «Lo que tengo», «Qué comprar» y el botón «Compré». */
export async function initCompras(): Promise<void> {
  const status = byId("co-status");
  const content = byId("co-content");
  const list = byId("co-list");
  const empty = byId("co-empty");
  const newBtn = byId<HTMLButtonElement>("co-new");
  const tabHave = byId("co-tab-have");
  const tabBuy = byId("co-tab-buy");

  let items: StockItem[] = [];
  let tab: "have" | "buy" = "have";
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
        : "No pudimos cargar tus compras.";
    newBtn.disabled = flags.readOnly || items.length === 0;
    tabHave.setAttribute("aria-pressed", String(tab === "have"));
    tabBuy.setAttribute("aria-pressed", String(tab === "buy"));
    const shown = tab === "buy" ? items.filter((i) => i.toBuy) : items;
    empty.hidden = shown.length > 0;
    empty.textContent =
      items.length === 0
        ? "Aún no tienes ingredientes. Créalos en «Platos»."
        : tab === "buy"
          ? "Por ahora no te falta nada."
          : "";
    list.replaceChildren(
      ...shown.map((i) => {
        const li = el("li", "px-4 py-3 font-medium", stockLine(i));
        if (i.toBuy) li.className += " text-[var(--color-danger)]";
        return li;
      }),
    );
  }

  async function load(): Promise<void> {
    attempted = true;
    try {
      const allFresh = await loadScreen<[{ items: StockItem[] }]>(
        [STOCK_PATH],
        (me, [stock], fresh) => {
          items = stock.items;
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
      if (applyFailure(failure, flags, bands).clearData) items = [];
    } finally {
      render();
    }
  }

  tabHave.addEventListener("click", () => {
    tab = "have";
    render();
  });
  tabBuy.addEventListener("click", () => {
    tab = "buy";
    render();
  });

  // ------------------------------------------------------------------ «Compré»
  const dialog = byId<HTMLDialogElement>("co-dialog");
  const ingredient = byId<HTMLSelectElement>("co-ingredient");
  const qty = byId<HTMLInputElement>("co-qty");
  const unit = byId<HTMLSelectElement>("co-unit");
  const paid = byId<HTMLInputElement>("co-paid");
  const error = byId("co-error");
  const save = byId<HTMLButtonElement>("co-save");

  function showError(text: string): void {
    error.textContent = text;
    error.hidden = false;
  }

  function fillUnits(): void {
    const chosen = items.find((i) => i.ingredientId === ingredient.value);
    unit.replaceChildren(
      ...(chosen ? quantityUnits(chosen.unit) : []).map((u) => {
        const o = el("option", "", u);
        o.value = u;
        return o;
      }),
    );
  }

  ingredient.addEventListener("change", fillUnits);
  newBtn.addEventListener("click", () => {
    ingredient.replaceChildren(
      ...items.map((i) => {
        const o = el("option", "", i.name);
        o.value = i.ingredientId;
        return o;
      }),
    );
    fillUnits();
    qty.value = "";
    paid.value = "";
    error.hidden = true;
    save.disabled = flags.readOnly;
    dialog.showModal();
  });
  byId("co-close").addEventListener("click", () => dialog.close());
  byId("co-cancel").addEventListener("click", () => dialog.close());
  byId<HTMLFormElement>("co-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const chosen = items.find((i) => i.ingredientId === ingredient.value);
    const result = purchaseBody({
      ingredientId: chosen?.ingredientId ?? "",
      unit: chosen?.unit ?? "kg",
      quantityText: qty.value,
      written: unit.value as QuantityUnit,
      paidText: paid.value,
    });
    if (!result.ok) return showError(result.error);
    error.hidden = true;
    void (async () => {
      try {
        await savePurchase(result.body);
      } catch (err) {
        const failure = classifyError(err);
        if (failure.kind === "unauthorized") return;
        if (failure.kind === "readonly") {
          flags.readOnly = true;
          render();
        }
        return showError(errorText(err));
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
