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
  dishCost,
  moneyInput,
  parseDecimal,
  parseMinor,
  quantityUnits,
  signedMoney,
  toBaseQuantity,
  type IngredientUnit,
  type QuantityUnit,
} from "./platos-calc";
import {
  createDish,
  createIngredient,
  deleteDish,
  deleteIngredient,
  DISHES_PATH,
  INGREDIENTS_PATH,
  VERDICTS_PATH,
  saveEstimate,
  updateDish,
  updateIngredient,
  type Dish,
  type Ingredient,
  type Verdicts,
} from "./platos-data";
import { ingredientText, verdictLine } from "./platos-view";

/** Texto de un fallo al guardar o borrar: el «message» del servidor si lo trae. */
function saveErrorText(err: unknown): string {
  if (err instanceof OwnerApiError) {
    return err.serverMessage ?? apiErrorText(err.code);
  }
  return apiErrorText("request_failed");
}

/** Pantalla Platos: ingredientes y platos con coste, precio de venta y ganancia al instante. */
export async function initPlatos(): Promise<void> {
  const status = byId("pl-status");
  const content = byId("pl-content");
  const ingList = byId("pl-ing-list");
  const ingEmpty = byId("pl-ing-empty");
  const dishList = byId("pl-dish-list");
  const dishEmpty = byId("pl-dish-empty");
  const ingNew = byId<HTMLButtonElement>("pl-ing-new");
  const dishNew = byId<HTMLButtonElement>("pl-dish-new");
  const estCard = byId<HTMLFormElement>("pl-est-card");
  const estInput = byId<HTMLInputElement>("pl-est");
  const estError = byId("pl-est-error");

  let ingredients: Ingredient[] = [];
  let dishes: Dish[] = [];
  let verdicts: Verdicts | null = null;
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
        : "No pudimos cargar tus platos.";
    ingNew.disabled = flags.readOnly;
    dishNew.disabled = flags.readOnly;
    ingEmpty.hidden = ingredients.length > 0;
    dishEmpty.hidden = dishes.length > 0;
    ingList.replaceChildren(
      ...ingredients.map((i) =>
        rowButton(ingredientText(i, currency), () => openIngredient(i)),
      ),
    );
    estCard.hidden = !(verdicts?.askEstimate ?? false);
    dishList.replaceChildren(
      ...dishes.map((d) => {
        const v = verdicts?.dishes.find((x) => x.id === d.id)?.verdict;
        const li = rowButton(d.name, () => openDish(d));
        if (v) {
          const line = verdictLine(v, currency);
          const btn = li.firstElementChild as HTMLButtonElement;
          btn.replaceChildren(
            el("span", "block font-semibold", `${line.icon} ${d.name}`),
            el("span", "block t-secondary", line.text),
            ...(line.hint ? [el("span", "block t-meta", line.hint)] : []),
          );
        }
        return li;
      }),
    );
  }

  function rowButton(text: string, onClick: () => void): HTMLLIElement {
    const li = el("li");
    const b = el(
      "button",
      "block min-h-11 w-full px-4 py-3 text-left hover:bg-[var(--color-paper)]",
      text,
    );
    b.type = "button";
    b.addEventListener("click", onClick);
    li.append(b);
    return li;
  }

  async function load(): Promise<void> {
    attempted = true;
    try {
      const allFresh = await loadScreen<
        [{ ingredients: Ingredient[] }, { dishes: Dish[] }, Verdicts]
      >(
        [INGREDIENTS_PATH, DISHES_PATH, VERDICTS_PATH],
        (me, [ing, dis, ver], fresh) => {
          ingredients = ing.ingredients;
          dishes = dis.dishes;
          verdicts = ver;
          currency = me.tenant.currency;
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
      if (applyFailure(failure, flags, bands).clearData) {
        ingredients = [];
        dishes = [];
        verdicts = null;
      }
    } finally {
      render();
    }
  }

  /** Cierra el diálogo y vuelve a cargar; si falla, muestra el error dentro. */
  async function run(
    action: () => Promise<unknown>,
    dialog: HTMLDialogElement,
    error: HTMLElement,
  ): Promise<void> {
    error.hidden = true;
    try {
      await action();
    } catch (err) {
      const failure = classifyError(err);
      if (failure.kind === "unauthorized") return;
      if (failure.kind === "readonly") {
        flags.readOnly = true;
        render();
      }
      error.textContent = saveErrorText(err);
      error.hidden = false;
      return;
    }
    dialog.close();
    await load();
  }

  // ------------------------------------------------------------ ingrediente
  const ingDialog = byId<HTMLDialogElement>("pl-ing-dialog");
  const ingName = byId<HTMLInputElement>("pl-ing-name");
  const ingUnit = byId<HTMLSelectElement>("pl-ing-unit");
  const ingPrice = byId<HTMLInputElement>("pl-ing-price");
  const ingError = byId("pl-ing-error");
  const ingConfirm = byId("pl-ing-confirm");
  const ingDelete = byId<HTMLButtonElement>("pl-ing-delete");
  const ingSave = byId<HTMLButtonElement>("pl-ing-save");
  let editingIng: Ingredient | null = null;

  function openIngredient(i: Ingredient | null): void {
    editingIng = i;
    byId("pl-ing-title").textContent = i
      ? "Editar ingrediente"
      : "Nuevo ingrediente";
    ingName.value = i?.name ?? "";
    ingUnit.value = i?.unit ?? "kg";
    ingPrice.value = i ? moneyInput(i.priceMinor) : "";
    ingError.hidden = true;
    ingConfirm.hidden = true;
    ingDelete.hidden = i === null || flags.readOnly;
    ingSave.disabled = flags.readOnly;
    ingDialog.showModal();
  }
  ingNew.addEventListener("click", () => openIngredient(null));
  byId("pl-ing-close").addEventListener("click", () => ingDialog.close());
  byId("pl-ing-cancel").addEventListener("click", () => ingDialog.close());
  ingDelete.addEventListener("click", () => {
    ingConfirm.hidden = false;
  });
  byId("pl-ing-confirm-no").addEventListener("click", () => {
    ingConfirm.hidden = true;
  });
  byId("pl-ing-confirm-yes").addEventListener("click", () => {
    if (!editingIng) return;
    const id = editingIng.id;
    ingConfirm.hidden = true;
    void run(() => deleteIngredient(id), ingDialog, ingError);
  });
  byId<HTMLFormElement>("pl-ing-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const name = ingName.value.trim();
    const priceMinor = parseMinor(ingPrice.value);
    if (name === "") return showError(ingError, "Escribe el nombre.");
    if (priceMinor === null) {
      return showError(
        ingError,
        "Escribe el precio con números (por ejemplo 4,50).",
      );
    }
    const body = { name, unit: ingUnit.value as IngredientUnit, priceMinor };
    const id = editingIng?.id;
    void run(
      () => (id ? updateIngredient(id, body) : createIngredient(body)),
      ingDialog,
      ingError,
    );
  });

  function showError(box: HTMLElement, text: string): void {
    box.textContent = text;
    box.hidden = false;
  }

  // ------------------------------------------------------------------ plato
  const dishDialog = byId<HTMLDialogElement>("pl-dish-dialog");
  const dishName = byId<HTMLInputElement>("pl-dish-name");
  const dishPrice = byId<HTMLInputElement>("pl-dish-price");
  const dishWeb = byId<HTMLInputElement>("pl-dish-web");
  const dishLines = byId("pl-dish-lines");
  const dishError = byId("pl-dish-error");
  const dishConfirm = byId("pl-dish-confirm");
  const dishDelete = byId<HTMLButtonElement>("pl-dish-delete");
  const dishSave = byId<HTMLButtonElement>("pl-dish-save");
  const addLine = byId<HTMLButtonElement>("pl-dish-add-line");
  let editingDish: Dish | null = null;

  type LineNodes = {
    li: HTMLLIElement;
    ingredient: HTMLSelectElement;
    amount: HTMLInputElement;
    unit: HTMLSelectElement;
  };
  let lines: LineNodes[] = [];

  function ingredientOf(line: LineNodes): Ingredient | undefined {
    return ingredients.find((i) => i.id === line.ingredient.value);
  }

  /** Líneas válidas escritas ahora: ingrediente + cantidad ya en kg/l/ud. */
  function currentItems(): { ingredientId: string; quantity: number }[] {
    const items: { ingredientId: string; quantity: number }[] = [];
    for (const line of lines) {
      const ing = ingredientOf(line);
      const n = parseDecimal(line.amount.value);
      if (!ing || n === null) continue;
      items.push({
        ingredientId: ing.id,
        quantity: toBaseQuantity(n, line.unit.value as QuantityUnit),
      });
    }
    return items;
  }

  function updateSummary(): void {
    const cost = dishCost(currentItems(), ingredients);
    const sale = parseMinor(dishPrice.value) ?? 0;
    byId("pl-dish-cost").textContent = signedMoney(cost, currency);
    byId("pl-dish-sale").textContent = signedMoney(sale, currency);
    byId("pl-dish-profit").textContent = signedMoney(sale - cost, currency);
  }

  function fillUnits(line: LineNodes, keep?: string): void {
    const ing = ingredientOf(line);
    const options = ing ? quantityUnits(ing.unit) : [];
    line.unit.replaceChildren(
      ...options.map((u) => {
        const o = el("option", "", u);
        o.value = u;
        return o;
      }),
    );
    if (keep && options.includes(keep as QuantityUnit)) line.unit.value = keep;
  }

  function addLineRow(ingredientId: string, amount: string): void {
    const li = el("li", "flex flex-wrap items-center gap-2");
    const ingredient = el("select", "field min-w-0 flex-1 basis-40");
    ingredient.setAttribute("aria-label", "Ingrediente");
    for (const i of ingredients) {
      const o = el("option", "", i.name);
      o.value = i.id;
      ingredient.append(o);
    }
    ingredient.value = ingredientId;
    const amountInput = el("input", "field num w-24");
    amountInput.inputMode = "decimal";
    amountInput.setAttribute("aria-label", "Cantidad");
    amountInput.value = amount;
    const unit = el("select", "field w-20");
    unit.setAttribute("aria-label", "Unidad");
    const remove = el("button", "btn shrink-0", "Quitar");
    remove.type = "button";
    const line: LineNodes = { li, ingredient, amount: amountInput, unit };
    fillUnits(line);
    ingredient.addEventListener("change", () => {
      fillUnits(line, line.unit.value);
      updateSummary();
    });
    amountInput.addEventListener("input", updateSummary);
    unit.addEventListener("change", updateSummary);
    remove.addEventListener("click", () => {
      lines = lines.filter((l) => l !== line);
      li.remove();
      updateSummary();
    });
    li.append(ingredient, amountInput, unit, remove);
    lines.push(line);
    dishLines.append(li);
  }

  function openDish(d: Dish | null): void {
    editingDish = d;
    byId("pl-dish-title").textContent = d ? "Editar plato" : "Nuevo plato";
    dishName.value = d?.name ?? "";
    dishPrice.value = d ? moneyInput(d.salePriceMinor) : "";
    dishWeb.checked = d ? d.showOnWeb : true;
    lines = [];
    dishLines.replaceChildren();
    for (const item of d?.items ?? []) {
      if (ingredients.some((i) => i.id === item.ingredientId)) {
        addLineRow(item.ingredientId, String(item.quantity));
      }
    }
    byId("pl-dish-noing").hidden = ingredients.length > 0;
    addLine.disabled = ingredients.length === 0;
    dishError.hidden = true;
    dishConfirm.hidden = true;
    dishDelete.hidden = d === null || flags.readOnly;
    dishSave.disabled = flags.readOnly;
    updateSummary();
    dishDialog.showModal();
  }
  dishNew.addEventListener("click", () => openDish(null));
  addLine.addEventListener("click", () => {
    const first = ingredients[0];
    if (!first) return;
    addLineRow(first.id, "");
    updateSummary();
  });
  dishPrice.addEventListener("input", updateSummary);
  byId("pl-dish-close").addEventListener("click", () => dishDialog.close());
  byId("pl-dish-cancel").addEventListener("click", () => dishDialog.close());
  dishDelete.addEventListener("click", () => {
    dishConfirm.hidden = false;
  });
  byId("pl-dish-confirm-no").addEventListener("click", () => {
    dishConfirm.hidden = true;
  });
  byId("pl-dish-confirm-yes").addEventListener("click", () => {
    if (!editingDish) return;
    const id = editingDish.id;
    dishConfirm.hidden = true;
    void run(() => deleteDish(id), dishDialog, dishError);
  });
  byId<HTMLFormElement>("pl-dish-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const name = dishName.value.trim();
    const salePriceMinor = parseMinor(dishPrice.value);
    if (name === "")
      return showError(dishError, "Escribe el nombre del plato.");
    if (salePriceMinor === null) {
      return showError(
        dishError,
        "Escribe el precio de venta con números (por ejemplo 9,50).",
      );
    }
    const seen = new Set<string>();
    for (const line of lines) {
      const n = parseDecimal(line.amount.value);
      const quantity =
        n === null ? 0 : toBaseQuantity(n, line.unit.value as QuantityUnit);
      if (quantity <= 0) {
        return showError(
          dishError,
          "Cada ingrediente necesita una cantidad mayor que cero.",
        );
      }
      if (seen.has(line.ingredient.value)) {
        return showError(
          dishError,
          "Un ingrediente solo puede estar una vez. Junta las cantidades.",
        );
      }
      seen.add(line.ingredient.value);
    }
    const body = {
      name,
      salePriceMinor,
      items: currentItems(),
      showOnWeb: dishWeb.checked,
    };
    const id = editingDish?.id;
    void run(
      () => (id ? updateDish(id, body) : createDish(body)),
      dishDialog,
      dishError,
    );
  });

  estCard.addEventListener("submit", (event) => {
    event.preventDefault();
    const n = parseDecimal(estInput.value);
    if (n === null || !Number.isInteger(n) || n < 1 || n > 1_000_000) {
      return showError(estError, "Escribe un número entero, por ejemplo 600.");
    }
    estError.hidden = true;
    void (async () => {
      try {
        await saveEstimate(n);
      } catch (err) {
        const failure = classifyError(err);
        if (failure.kind === "unauthorized") return;
        showError(estError, saveErrorText(err));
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
