import { apiErrorText, OwnerApiError } from "./api";
import { dayInZone } from "@local-saas-engine/core/local-day";
import { attachCellSave } from "./cell-save";
import {
  countStock,
  createIngredient,
  deleteIngredient,
  DISHES_PATH,
  INGREDIENTS_PATH,
  setIngredientMin,
  STOCK_PATH,
  updateIngredient,
  type DishUse,
  type Ingredient,
  type IngredientBody,
  type StockItem,
} from "./ingredientes-data";
import {
  buyAtSuggestions,
  formatQuantity,
  ingredientRows,
  type IngredientRow,
} from "./ingredientes-view";
import { businessZone, type Me } from "./shell";
import {
  applyFailure,
  byId,
  classifyError,
  el,
  initBands,
  loadScreen,
  type Flags,
} from "./panel-common";
import { initShoppingList } from "./lista-compra-app";
import { moneyInput, parseDecimal, parseMinor } from "./platos-calc";

function errorText(err: unknown): string {
  if (err instanceof OwnerApiError) {
    return err.serverMessage ?? apiErrorText(err.code);
  }
  return apiErrorText("request_failed");
}

/** Cantidad escrita («0,5») → número con 3 decimales; vacío → null; texto malo → undefined. */
function quantityText(text: string): number | null | undefined {
  if (text.trim() === "") return null;
  const n = parseDecimal(text);
  if (n === null) return undefined;
  return Math.round(n * 1000) / 1000;
}

/** Pantalla Ingredientes: tabla que se edita casilla a casilla y «Contar lo que hay». */
export async function initIngredientes(): Promise<void> {
  const status = byId("in-status");
  const content = byId("in-content");
  const body = byId("in-body");
  const errorBox = byId("in-error");
  const countBtn = byId<HTMLButtonElement>("in-count");
  const countSave = byId<HTMLButtonElement>("in-count-save");
  const countCancel = byId<HTMLButtonElement>("in-count-cancel");
  const countHint = byId("in-count-hint");
  const newInput = byId<HTMLInputElement>("in-new");
  const newMsg = byId("in-new-msg");
  const datalist = byId("in-buyat");

  let ingredients: Ingredient[] = [];
  let stock: StockItem[] = [];
  let dishes: DishUse[] = [];
  let counting = false;
  let me: Me | null = null;
  let loaded = false;
  let attempted = false;
  const flags: Flags = {
    offline: navigator.onLine === false,
    readOnly: false,
    blocked: false,
  };
  const bands = initBands(() => void load(true));
  const list = initShoppingList({
    rows: () => ingredientRows(ingredients, stock, dishes),
    ingredients: () => ingredients,
    storeName: () => me?.tenant.name ?? "",
    today: () => dayInZone(Date.now(), me ? businessZone(me) : "UTC"),
    readOnly: () => flags.readOnly,
    reload: () => load(true),
  });
  /** Casillas del conteo, por ingrediente. */
  const countInputs = new Map<string, HTMLInputElement>();
  const countStart = new Map<string, string>();

  function showError(text: string | null): void {
    errorBox.hidden = text === null;
    errorBox.textContent = text ?? "";
  }

  function cell(child: HTMLElement): HTMLElement {
    const wrap = el("div", "cell");
    wrap.append(child, el("span", "cell-msg"));
    wrap.querySelector(".cell-msg")?.setAttribute("role", "alert");
    return wrap;
  }
  function td(...children: (HTMLElement | string)[]): HTMLTableCellElement {
    const c = document.createElement("td");
    c.append(...children);
    return c;
  }
  function textInput(
    value: string,
    label: string,
    opts: { numeric?: boolean; list?: string } = {},
  ): HTMLInputElement {
    const i = el("input", opts.numeric ? "field num" : "field");
    i.value = value;
    i.setAttribute("aria-label", label);
    if (opts.numeric) i.inputMode = "decimal";
    if (opts.list) i.setAttribute("list", opts.list);
    i.autocomplete = "off";
    i.disabled = flags.readOnly;
    return i;
  }

  /** Guarda un cambio de una casilla del ingrediente (nombre, unidad, precio, aprovecho, sitio). */
  async function saveField(
    id: string,
    patch: Partial<IngredientBody>,
    row: HTMLElement,
  ): Promise<string | null> {
    const current = ingredients.find((i) => i.id === id);
    if (!current) return "No encontramos ese ingrediente.";
    const next: IngredientBody = {
      name: current.name,
      unit: current.unit,
      priceMinor: current.priceMinor,
      yieldPct: current.yieldPct,
      buyAt: current.buyAt,
      ...patch,
    };
    try {
      const saved = await updateIngredient(id, next);
      Object.assign(current, saved);
    } catch (err) {
      if (classifyError(err).kind === "unauthorized") return null;
      return errorText(err);
    }
    refreshRow(current, row);
    return null;
  }

  /** Solo cambia lo que depende de lo guardado en esa fila (precio real y aviso de precio). */
  function refreshRow(i: Ingredient, row: HTMLElement): void {
    const r = ingredientRows([i], [], [])[0]!;
    const real = row.querySelector("[data-real]");
    if (real) real.textContent = realText(r);
    const warn = row.querySelector("[data-warn]");
    if (warn) (warn as HTMLElement).hidden = !r.missingPrice;
    datalist.replaceChildren(
      ...buyAtSuggestions(ingredientRows(ingredients, stock, dishes)).map(
        (s) => {
          const o = el("option");
          o.value = s;
          return o;
        },
      ),
    );
  }

  const realText = (r: IngredientRow): string =>
    r.realPriceMinor === null ? "—" : moneyInput(r.realPriceMinor);

  function buildRow(r: IngredientRow): HTMLTableRowElement {
    const tr = document.createElement("tr");

    const name = textInput(r.name, `Nombre de ${r.name}`);
    attachCellSave(name, async (v) =>
      v.trim() === ""
        ? "Escribe el nombre."
        : saveField(r.id, { name: v.trim() }, tr),
    );

    const unit = el("select", "field");
    for (const u of ["kg", "l", "ud"] as const) {
      const o = el("option", "", u);
      o.value = u;
      unit.append(o);
    }
    unit.value = r.unit;
    unit.setAttribute("aria-label", `Se compra por, ${r.name}`);
    unit.disabled = flags.readOnly;
    attachCellSave(unit, (v) =>
      saveField(r.id, { unit: v as IngredientBody["unit"] }, tr),
    );

    const price = textInput(
      r.priceMinor === null ? "" : moneyInput(r.priceMinor),
      `Precio de ${r.name}`,
      { numeric: true },
    );
    attachCellSave(price, async (v) => {
      if (v.trim() === "") return saveField(r.id, { priceMinor: null }, tr);
      const minor = parseMinor(v);
      if (minor === null) return "Escribe un precio, por ejemplo 2,50.";
      return saveField(r.id, { priceMinor: minor }, tr);
    });

    const yieldIn = textInput(String(r.yieldPct), `Aprovecho de ${r.name}`, {
      numeric: true,
    });
    attachCellSave(yieldIn, async (v) => {
      const n = parseDecimal(v.replace("%", ""));
      if (n === null || !Number.isInteger(n) || n < 1 || n > 100) {
        return "Escribe un número entre 1 y 100.";
      }
      return saveField(r.id, { yieldPct: n }, tr);
    });

    const min = textInput(
      r.minQuantity === null ? "" : formatQuantity(r.minQuantity),
      `Mínimo de ${r.name}`,
      { numeric: true },
    );
    attachCellSave(min, async (v) => {
      const q = quantityText(v);
      if (q === undefined || q === 0) {
        return "Escribe un número mayor que 0, o déjalo vacío.";
      }
      try {
        await setIngredientMin(r.id, q);
      } catch (err) {
        if (classifyError(err).kind === "unauthorized") return null;
        return errorText(err);
      }
      return null;
    });

    const buyAt = textInput(r.buyAt ?? "", `Dónde comprar ${r.name}`, {
      list: "in-buyat",
    });
    buyAt.maxLength = 40;
    attachCellSave(buyAt, (v) =>
      saveField(r.id, { buyAt: v.trim() === "" ? null : v.trim() }, tr),
    );

    const have = counting
      ? (() => {
          const i = textInput(
            r.onHand === null ? "" : formatQuantity(r.onHand),
            `Tengo de ${r.name}`,
            { numeric: true },
          );
          countInputs.set(r.id, i);
          countStart.set(r.id, i.value);
          return cell(i);
        })()
      : el(
          "span",
          "num",
          r.onHand === null ? "—" : `${formatQuantity(r.onHand)} ${r.unit}`,
        );

    const warn = el("span", "t-secondary", " ⚠ falta precio");
    warn.dataset["warn"] = "";
    warn.hidden = !r.missingPrice;
    const dishes = el("span", "num", String(r.dishCount));
    const real = el("span", "num", realText(r));
    real.dataset["real"] = "";

    const del = el("button", "btn", "Borrar");
    del.type = "button";
    del.disabled = flags.readOnly;
    del.addEventListener("click", () => {
      if (!window.confirm(`¿Borrar ${r.name}?`)) return;
      showError(null);
      void (async () => {
        try {
          await deleteIngredient(r.id);
        } catch (err) {
          if (classifyError(err).kind === "unauthorized") return;
          return showError(errorText(err));
        }
        await load(true);
      })();
    });

    tr.append(
      td(cell(name)),
      td(cell(unit)),
      td(cell(price)),
      td(cell(yieldIn)),
      td(real),
      td(have),
      td(cell(min)),
      td(cell(buyAt)),
      td(dishes, warn),
      td(del),
    );
    return tr;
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
        : "No pudimos cargar tus ingredientes.";
    countBtn.hidden = counting;
    countBtn.disabled = flags.readOnly || ingredients.length === 0;
    countSave.hidden = !counting;
    countCancel.hidden = !counting;
    countHint.hidden = !counting;
    newInput.disabled = flags.readOnly;
    countInputs.clear();
    countStart.clear();
    const rows = ingredientRows(ingredients, stock, dishes);
    datalist.replaceChildren(
      ...buyAtSuggestions(rows).map((s) => {
        const o = el("option");
        o.value = s;
        return o;
      }),
    );
    if (rows.length === 0) {
      const empty = document.createElement("tr");
      const c = td("Aún no tienes ingredientes. Escribe el primero abajo.");
      c.colSpan = 10;
      empty.append(c);
      body.replaceChildren(empty);
    } else {
      body.replaceChildren(...rows.map(buildRow));
    }
    list.render();
  }

  async function load(showing = loaded): Promise<void> {
    attempted = true;
    try {
      const allFresh = await loadScreen<
        [
          { ingredients: Ingredient[] },
          { items: StockItem[] },
          { dishes: DishUse[] },
        ]
      >(
        [INGREDIENTS_PATH, STOCK_PATH, DISHES_PATH],
        (meNow, [ing, st, dis], fresh) => {
          // No se repinta la tabla mientras el dueño cuenta: se perdería lo escrito.
          if (counting && loaded) return;
          me = meNow;
          ingredients = ing.ingredients;
          stock = st.items;
          dishes = dis.dishes;
          flags.blocked = false;
          flags.readOnly = meNow.readOnly;
          loaded = true;
          if (fresh) bands.setError(null);
          render();
        },
        showing,
      );
      flags.offline = !allFresh;
    } catch (err) {
      const failure = classifyError(err);
      if (failure.kind === "unauthorized") return;
      if (applyFailure(failure, flags, bands).clearData) {
        ingredients = [];
        stock = [];
        dishes = [];
      }
    } finally {
      if (!counting) render();
      else {
        bands.setOffline(flags.offline);
        bands.setReadOnly(flags.readOnly && !flags.blocked);
      }
    }
  }

  // ----------------------------------------------------- «Contar lo que hay»
  countBtn.addEventListener("click", () => {
    showError(null);
    counting = true;
    render();
  });
  countCancel.addEventListener("click", () => {
    showError(null);
    counting = false;
    render();
  });
  countSave.addEventListener("click", () => {
    showError(null);
    const counts: { ingredientId: string; quantity: number }[] = [];
    for (const [id, input] of countInputs) {
      if (input.value.trim() === countStart.get(id)) continue;
      const q = quantityText(input.value);
      if (q === undefined) {
        input.setAttribute("aria-invalid", "true");
        input.focus();
        return showError(
          "Escribe solo números en lo que tienes, por ejemplo 2,5.",
        );
      }
      if (q === null) continue;
      input.removeAttribute("aria-invalid");
      counts.push({ ingredientId: id, quantity: q });
    }
    if (counts.length === 0) {
      counting = false;
      render();
      return;
    }
    countSave.disabled = true;
    void (async () => {
      try {
        await countStock(counts);
      } catch (err) {
        countSave.disabled = false;
        const failure = classifyError(err);
        if (failure.kind === "unauthorized") return;
        if (failure.kind === "readonly") {
          flags.readOnly = true;
          bands.setReadOnly(true);
        }
        return showError(errorText(err));
      }
      countSave.disabled = false;
      counting = false;
      await load(true);
    })();
  });

  // ------------------------------------------------ Ingrediente nuevo
  newInput.addEventListener("change", () => {
    const name = newInput.value.trim();
    if (name === "") return;
    newMsg.textContent = "";
    void (async () => {
      try {
        await createIngredient({
          name,
          unit: "kg",
          priceMinor: null,
          yieldPct: 100,
          buyAt: null,
        });
      } catch (err) {
        if (classifyError(err).kind === "unauthorized") return;
        newMsg.textContent = errorText(err);
        return;
      }
      newInput.value = "";
      await load(true);
    })();
  });

  window.addEventListener("offline", () => {
    flags.offline = true;
    bands.setOffline(true);
  });
  render();
  await load(false);
}
