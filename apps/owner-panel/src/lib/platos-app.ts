import { apiErrorText, OwnerApiError, ownerFetch } from "./api";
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
} from "./platos-calc";
import {
  createDish,
  deleteDish,
  DISHES_PATH,
  VERDICTS_PATH,
  saveEstimate,
  updateDish,
  type Dish,
  type Verdicts,
} from "./platos-data";
import {
  createIngredient,
  INGREDIENTS_PATH,
  type Ingredient,
} from "./ingredientes-data";
import {
  canCreate,
  matchIngredients,
  unitForWritten,
  type PendingIngredient,
} from "./ingredient-picker";
import {
  dishRows,
  lowMarginText,
  sortDishRows,
  type DishRow,
  type SortKey,
} from "./platos-view";
import { parseWritten } from "./written-quantity";

/** Texto de un fallo al guardar o borrar: el «message» del servidor si lo trae. */
function saveErrorText(err: unknown): string {
  if (err instanceof OwnerApiError) {
    return err.serverMessage ?? apiErrorText(err.code);
  }
  return apiErrorText("request_failed");
}

const ICON = { rojo: "🔴", amarillo: "🟡", verde: "🟢" } as const;

/** Pantalla Platos: tabla de platos con ganancia, e ingredientes escritos dentro del plato. */
export async function initPlatos(): Promise<void> {
  const status = byId("pl-status");
  const content = byId("pl-content");
  const dishList = byId("pl-dish-list");
  const dishEmpty = byId("pl-dish-empty");
  const tableWrap = byId("pl-table-wrap");
  const lowBand = byId("pl-low");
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
  let sort: { key: SortKey; dir: 1 | -1 } | null = null;
  const flags: Flags = {
    offline: navigator.onLine === false,
    readOnly: false,
    blocked: false,
  };
  const bands = initBands(() => void load());

  function money(minor: number | null): string {
    return minor === null ? "—" : signedMoney(minor, currency);
  }

  function rowOf(r: DishRow): HTMLTableRowElement {
    const tr = el("tr");
    const dish = dishes.find((d) => d.id === r.id);
    const first = el("td");
    const btn = el(
      "button",
      "block min-h-11 text-left font-semibold",
      `${ICON[r.light]} ${r.name}`,
    );
    btn.type = "button";
    first.append(btn);
    if (r.note) first.append(el("span", "block t-meta", r.note));
    tr.append(
      first,
      el("td", "pl-wide num", money(r.costMinor)),
      el("td", "pl-wide num", money(r.saleMinor)),
      el("td", "num", money(r.profitMinor)),
      el("td", "num", r.percent === null ? "—" : `${r.percent}%`),
    );
    tr.addEventListener("click", () => {
      if (dish) openDish(dish);
    });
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
        : "No pudimos cargar tus platos.";
    dishNew.disabled = flags.readOnly;
    dishEmpty.hidden = dishes.length > 0;
    tableWrap.hidden = dishes.length === 0;
    estCard.hidden = !(verdicts?.askEstimate ?? false);
    const base = dishRows(dishes, verdicts, ingredients, currency);
    const low = lowMarginText(base);
    lowBand.hidden = low === null;
    lowBand.textContent = low ?? "";
    const rows = sort ? sortDishRows(base, sort.key, sort.dir) : base;
    dishList.replaceChildren(...rows.map(rowOf));
  }

  for (const b of document.querySelectorAll<HTMLButtonElement>("[data-sort]")) {
    b.addEventListener("click", () => {
      const key = b.dataset.sort as SortKey;
      sort = { key, dir: sort?.key === key && sort.dir === 1 ? -1 : 1 };
      render();
    });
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

  /** Pide los veredictos de nuevo sin esperar; la fila ya se ve calculada aquí. */
  function refreshVerdicts(): void {
    void ownerFetch<Verdicts>(VERDICTS_PATH)
      .then((v) => {
        verdicts = v;
        render();
      })
      .catch(() => undefined);
  }

  /** Quita el veredicto viejo de un plato para que su fila se calcule al momento. */
  function dropVerdict(id: string): void {
    if (verdicts) {
      verdicts = {
        ...verdicts,
        dishes: verdicts.dishes.filter((d) => d.id !== id),
      };
    }
  }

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
  const dishConfirmText = byId("pl-dish-confirm").querySelector("p")!;
  const dishDelete = byId<HTMLButtonElement>("pl-dish-delete");
  const dishSave = byId<HTMLButtonElement>("pl-dish-save");
  const addLine = byId<HTMLButtonElement>("pl-dish-add-line");
  let editingDish: Dish | null = null;

  type LineNodes = {
    li: HTMLLIElement;
    name: HTMLInputElement;
    sugg: HTMLElement;
    amount: HTMLInputElement;
    unitText: HTMLElement;
    newBox: HTMLElement;
    newUnit: HTMLSelectElement;
    newPrice: HTMLInputElement;
    picked: Ingredient | null;
    creating: boolean;
  };
  let lines: LineNodes[] = [];

  type Resolved =
    { kind: "existing"; ing: Ingredient } | { kind: "new"; name: string };

  function resolve(line: LineNodes): Resolved | null {
    const text = line.name.value.trim();
    if (text === "") return null;
    if (line.creating) return { kind: "new", name: text };
    if (line.picked && line.picked.name === text) {
      return { kind: "existing", ing: line.picked };
    }
    const exact = canCreate(text, ingredients)
      ? undefined
      : matchIngredients(text, ingredients)[0];
    return exact ? { kind: "existing", ing: exact } : null;
  }

  function lineUnit(line: LineNodes, r: Resolved): IngredientUnit {
    return r.kind === "existing"
      ? r.ing.unit
      : (line.newUnit.value as IngredientUnit);
  }

  /** Lo escrito en «Cantidad» pasado a kg/l/ud: «200 g» → 0,2; sin unidad, la del ingrediente. */
  function lineQuantity(line: LineNodes, unit: IngredientUnit): number | null {
    const w = parseWritten(line.amount.value);
    if (!w || w.name !== "" || w.quantity === null) return null;
    if (w.unit === null) return w.quantity;
    if (!quantityUnits(unit).includes(w.unit)) return null;
    return toBaseQuantity(w.quantity, w.unit);
  }

  function updateSummary(): void {
    const items: { ingredientId: string; quantity: number }[] = [];
    const extra: { id: string; priceMinor: number | null; yieldPct: number }[] =
      [];
    lines.forEach((line, n) => {
      const r = resolve(line);
      if (!r) return;
      const q = lineQuantity(line, lineUnit(line, r));
      if (q === null) return;
      if (r.kind === "existing") {
        items.push({ ingredientId: r.ing.id, quantity: q });
      } else {
        const id = `new:${n}`;
        extra.push({
          id,
          priceMinor: parseMinor(line.newPrice.value),
          yieldPct: 100,
        });
        items.push({ ingredientId: id, quantity: q });
      }
    });
    const cost = dishCost(items, [...ingredients, ...extra]);
    const sale = parseMinor(dishPrice.value) ?? 0;
    byId("pl-dish-cost").textContent = signedMoney(cost, currency);
    byId("pl-dish-sale").textContent = signedMoney(sale, currency);
    byId("pl-dish-profit").textContent = signedMoney(sale - cost, currency);
  }

  function refreshLine(line: LineNodes): void {
    const r = resolve(line);
    line.unitText.textContent = r?.kind === "existing" ? r.ing.unit : "";
    line.newBox.hidden = !line.creating;
  }

  function closeSugg(line: LineNodes): void {
    line.sugg.hidden = true;
    line.sugg.replaceChildren();
  }

  function showSugg(line: LineNodes): void {
    const text = line.name.value;
    const options: HTMLElement[] = matchIngredients(text, ingredients).map(
      (i) => {
        const b = el("button", "", `${i.name} (${i.unit})`);
        b.type = "button";
        b.addEventListener("click", () => {
          line.picked = i;
          line.creating = false;
          line.name.value = i.name;
          closeSugg(line);
          refreshLine(line);
          updateSummary();
          line.amount.focus();
        });
        return b;
      },
    );
    if (canCreate(text, ingredients)) {
      const b = el("button", "font-semibold", `Crear «${text.trim()}»`);
      b.type = "button";
      b.addEventListener("click", () => {
        line.creating = true;
        line.picked = null;
        line.newUnit.value = unitForWritten(
          parseWritten(line.amount.value)?.unit ?? null,
        );
        closeSugg(line);
        refreshLine(line);
        updateSummary();
        line.newPrice.focus();
      });
      options.push(b);
    }
    line.sugg.replaceChildren(...options);
    line.sugg.hidden = options.length === 0;
  }

  function addLineRow(ing: Ingredient | null, amount: string): void {
    const li = el("li", "flex flex-col gap-2");
    const top = el("div", "flex flex-wrap items-start gap-2");
    const nameWrap = el("div", "min-w-0 flex-1 basis-44");
    const name = el("input", "field");
    name.setAttribute("aria-label", "Ingrediente");
    name.placeholder = "Ingrediente";
    name.autocomplete = "off";
    name.maxLength = 80;
    name.value = ing?.name ?? "";
    const sugg = el("div", "pl-sugg mt-1");
    sugg.hidden = true;
    nameWrap.append(name, sugg);
    const amountInput = el("input", "field num w-24");
    amountInput.inputMode = "decimal";
    amountInput.setAttribute("aria-label", "Cantidad");
    amountInput.placeholder = "200 g";
    amountInput.autocomplete = "off";
    amountInput.value = amount;
    const unitText = el("span", "t-secondary self-center w-8");
    const remove = el("button", "btn shrink-0", "Quitar");
    remove.type = "button";
    top.append(nameWrap, amountInput, unitText, remove);

    const newBox = el("div", "card flex flex-wrap items-end gap-3");
    newBox.hidden = true;
    const unitLabel = el("label", "flex flex-col gap-1");
    unitLabel.append(el("span", "label", "Se compra por"));
    const newUnit = el("select", "field");
    for (const [v, t] of [
      ["kg", "Kilo (kg)"],
      ["l", "Litro (l)"],
      ["ud", "Unidad (ud)"],
    ] as const) {
      const o = el("option", "", t);
      o.value = v;
      newUnit.append(o);
    }
    unitLabel.append(newUnit);
    const priceLabel = el("label", "flex flex-col gap-1");
    priceLabel.append(el("span", "label", "Precio (opcional)"));
    const newPrice = el("input", "field num w-28");
    newPrice.inputMode = "decimal";
    newPrice.autocomplete = "off";
    priceLabel.append(newPrice);
    newBox.append(unitLabel, priceLabel);

    const line: LineNodes = {
      li,
      name,
      sugg,
      amount: amountInput,
      unitText,
      newBox,
      newUnit,
      newPrice,
      picked: ing,
      creating: false,
    };
    name.addEventListener("input", () => {
      line.picked = null;
      line.creating = false;
      showSugg(line);
      refreshLine(line);
      updateSummary();
    });
    name.addEventListener("focus", () => {
      if (line.name.value.trim() !== "" && !resolve(line)) showSugg(line);
    });
    name.addEventListener("blur", () => {
      // Un instante para que cuente el toque en una sugerencia.
      setTimeout(() => closeSugg(line), 150);
    });
    amountInput.addEventListener("input", updateSummary);
    newUnit.addEventListener("change", updateSummary);
    newPrice.addEventListener("input", updateSummary);
    remove.addEventListener("click", () => {
      lines = lines.filter((l) => l !== line);
      li.remove();
      updateSummary();
    });
    li.append(top, newBox);
    lines.push(line);
    dishLines.append(li);
    refreshLine(line);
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
      const ing = ingredients.find((i) => i.id === item.ingredientId);
      if (ing) addLineRow(ing, String(item.quantity));
    }
    if (!d) addLineRow(null, "");
    dishError.hidden = true;
    dishConfirm.hidden = true;
    dishDelete.hidden = d === null || flags.readOnly;
    dishSave.disabled = flags.readOnly;
    updateSummary();
    dishDialog.showModal();
  }
  dishNew.addEventListener("click", () => openDish(null));
  addLine.addEventListener("click", () => {
    addLineRow(null, "");
    updateSummary();
    lines[lines.length - 1]?.name.focus();
  });
  dishPrice.addEventListener("input", updateSummary);
  byId("pl-dish-close").addEventListener("click", () => dishDialog.close());
  byId("pl-dish-cancel").addEventListener("click", () => dishDialog.close());
  dishDelete.addEventListener("click", () => {
    dishConfirmText.textContent = `¿Borrar ${editingDish?.name ?? "este plato"}?`;
    dishConfirm.hidden = false;
  });
  byId("pl-dish-confirm-no").addEventListener("click", () => {
    dishConfirm.hidden = true;
  });
  byId("pl-dish-confirm-yes").addEventListener("click", () => {
    if (!editingDish) return;
    const id = editingDish.id;
    dishConfirm.hidden = true;
    void (async () => {
      try {
        await deleteDish(id);
      } catch (err) {
        return failDish(err);
      }
      dishes = dishes.filter((d) => d.id !== id);
      dropVerdict(id);
      dishDialog.close();
      render();
      refreshVerdicts();
    })();
  });

  function failDish(err: unknown, prefix = ""): void {
    const failure = classifyError(err);
    if (failure.kind === "unauthorized") return;
    if (failure.kind === "readonly") {
      flags.readOnly = true;
      render();
    }
    showError(dishError, prefix + saveErrorText(err));
  }

  /** Lo escrito en las líneas ya validado: ingrediente (o nombre nuevo) y cantidad en kg/l/ud. */
  type Checked = { line: LineNodes; r: Resolved; quantity: number };
  function checkLines(): Checked[] | string {
    const out: Checked[] = [];
    const seen = new Set<string>();
    for (const line of lines) {
      const r = resolve(line);
      if (!r) {
        return line.name.value.trim() === ""
          ? "Escribe el ingrediente en cada línea o quita la que sobra."
          : `Elige «${line.name.value.trim()}» de la lista o pulsa «Crear».`;
      }
      const q = lineQuantity(line, lineUnit(line, r));
      if (q === null || q <= 0) {
        return `Escribe cuánto lleva de ${r.kind === "new" ? r.name : r.ing.name} (por ejemplo 200 g).`;
      }
      if (r.kind === "new" && line.newPrice.value.trim() !== "") {
        if (parseMinor(line.newPrice.value) === null) {
          return `El precio de ${r.name} se escribe con números (por ejemplo 4,50).`;
        }
      }
      const key =
        r.kind === "existing" ? r.ing.id : `new:${r.name.toLowerCase()}`;
      if (seen.has(key)) {
        return "Un ingrediente solo puede estar una vez. Junta las cantidades.";
      }
      seen.add(key);
      out.push({ line, r, quantity: q });
    }
    return out;
  }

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
    const checked = checkLines();
    if (typeof checked === "string") return showError(dishError, checked);
    dishError.hidden = true;
    dishSave.disabled = true;
    void (async () => {
      let createdAny = false;
      try {
        // 1. Ingredientes nuevos (se quedan aunque el plato falle).
        for (const c of checked) {
          if (c.r.kind !== "new") continue;
          const pending: PendingIngredient = {
            name: c.r.name,
            unit: c.line.newUnit.value as IngredientUnit,
            priceMinor: parseMinor(c.line.newPrice.value),
          };
          const made = await createIngredient({
            ...pending,
            yieldPct: 100,
            buyAt: null,
          });
          createdAny = true;
          ingredients = [...ingredients, made];
          c.line.picked = made;
          c.line.creating = false;
          c.line.name.value = made.name;
          refreshLine(c.line);
          c.r = { kind: "existing", ing: made };
        }
        // 2. El plato.
        const body = {
          name,
          salePriceMinor,
          items: checked.map((c) => ({
            ingredientId: (c.r as { ing: Ingredient }).ing.id,
            quantity: c.quantity,
          })),
          showOnWeb: dishWeb.checked,
        };
        const id = editingDish?.id;
        const saved = id ? await updateDish(id, body) : await createDish(body);
        const next: Dish = { id: saved.id, ...body };
        dishes = id
          ? dishes.map((d) => (d.id === id ? next : d))
          : [...dishes, next];
        dropVerdict(saved.id);
        dishDialog.close();
        render();
        refreshVerdicts();
      } catch (err) {
        failDish(
          err,
          createdAny
            ? "Los ingredientes nuevos ya quedaron guardados. El plato no. "
            : "",
        );
        render();
      } finally {
        dishSave.disabled = flags.readOnly;
      }
    })();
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
