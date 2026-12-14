import { apiErrorText, OwnerApiError } from "./api";
import { dayLabel } from "./day-text";
import {
  createIngredient,
  savePurchases,
  type Ingredient,
} from "./ingredientes-data";
import { formatQuantity, type IngredientRow } from "./ingredientes-view";
import {
  loadDraft,
  saveDraft,
  shoppingGroups,
  whatsappHref,
  whatsappText,
  type ShoppingDraft,
} from "./lista-compra";
import { byId, classifyError, el } from "./panel-common";
import {
  moneyInput,
  parseDecimal,
  parseMinor,
  toBaseQuantity,
  type IngredientUnit,
} from "./platos-calc";
import { getSupabase } from "./session";
import { parseWritten, type WrittenUnit } from "./written-quantity";

export type ListContext = {
  rows: () => IngredientRow[];
  ingredients: () => Ingredient[];
  storeName: () => string;
  /** Día de hoy del negocio (AAAA-MM-DD), no el del móvil. */
  today: () => string;
  readOnly: () => boolean;
  reload: () => Promise<void>;
};

function errorText(err: unknown): string {
  if (err instanceof OwnerApiError) {
    return err.serverMessage ?? apiErrorText(err.code);
  }
  return apiErrorText("request_failed");
}

/** Pasa lo escrito («g», «ml», sin unidad) a la unidad del ingrediente; null si no cuadra. */
function toIngredientUnit(
  quantity: number,
  written: WrittenUnit | null,
  wanted: IngredientUnit | null,
): { quantity: number; unit: IngredientUnit } | null {
  const unit: IngredientUnit =
    written === "g" || written === "kg"
      ? "kg"
      : written === "ml" || written === "l"
        ? "l"
        : written === "ud"
          ? "ud"
          : (wanted ?? "ud");
  if (wanted !== null && unit !== wanted) return null;
  return { quantity: toBaseQuantity(quantity, written ?? unit), unit };
}

/** «Lista de la compra»: sección que se abre y cierra dentro de Ingredientes. */
export function initShoppingList(ctx: ListContext): { render: () => void } {
  const section = byId("in-list");
  const openBtn = byId<HTMLButtonElement>("in-list-open");
  const groupsBox = byId("in-list-groups");
  const extrasBox = byId("in-list-extras");
  const title = byId("in-list-title");
  const msg = byId("in-list-msg");
  const extraInput = byId<HTMLInputElement>("in-list-extra");
  const buyBtn = byId<HTMLButtonElement>("in-list-buy");
  const pdfBtn = byId<HTMLButtonElement>("in-list-pdf");
  const waLink = byId<HTMLAnchorElement>("in-list-wa");

  let userId: string | null = null;
  let draft: ShoppingDraft = { ticks: {}, extras: [] };
  let open = false;

  const storage = (): Storage | null =>
    typeof localStorage === "undefined" ? null : localStorage;

  async function ensureDraft(): Promise<void> {
    if (userId !== null) return;
    const { data } = await getSupabase().auth.getSession();
    userId = data.session?.user.id ?? null;
    if (userId !== null) draft = loadDraft(userId, storage());
  }
  function persist(): void {
    if (userId !== null) saveDraft(userId, draft, storage());
  }
  const say = (text: string): void => {
    msg.textContent = text;
    msg.hidden = text === "";
  };

  function numberInput(
    value: string,
    label: string,
    onChange: (text: string) => void,
  ): HTMLInputElement {
    const i = el("input", "field num");
    i.value = value;
    i.inputMode = "decimal";
    i.autocomplete = "off";
    i.setAttribute("aria-label", label);
    i.disabled = ctx.readOnly();
    i.addEventListener("change", () => onChange(i.value));
    return i;
  }

  function renderGroups(): void {
    const groups = shoppingGroups(ctx.rows());
    if (groups.length === 0) {
      groupsBox.replaceChildren(
        el(
          "p",
          "t-secondary",
          "Hoy no falta nada. Cuenta lo que hay y marca un mínimo en cada ingrediente para ver aquí lo que toca comprar.",
        ),
      );
    } else {
      groupsBox.replaceChildren(
        ...groups.map((g) => {
          const wrap = el("div", "in-list-group");
          wrap.append(el("h3", "t-heading", g.place));
          for (const item of g.items) {
            const tick = draft.ticks[item.ingredientId];
            const line = el("div", "in-list-line");
            const box = el("input");
            box.type = "checkbox";
            box.checked = tick !== undefined;
            box.disabled = ctx.readOnly();
            box.setAttribute("aria-label", `Ya lo tengo: ${item.name}`);
            const qty = numberInput(
              formatQuantity(tick?.quantity ?? item.quantity),
              `Cantidad de ${item.name}`,
              (text) => {
                const n = parseDecimal(text);
                if (n === null || n <= 0) {
                  say("Escribe una cantidad, por ejemplo 2,5.");
                  return;
                }
                say("");
                const cur = draft.ticks[item.ingredientId];
                draft.ticks[item.ingredientId] = {
                  quantity: n,
                  paidMinor: cur?.paidMinor ?? null,
                };
                box.checked = true;
                persist();
              },
            );
            const paid = numberInput(
              tick?.paidMinor == null ? "" : moneyInput(tick.paidMinor),
              `Pagué por ${item.name}`,
              (text) => {
                const minor = text.trim() === "" ? null : parseMinor(text);
                if (text.trim() !== "" && minor === null) {
                  say("Escribe cuánto pagaste, por ejemplo 2,50.");
                  return;
                }
                say("");
                const cur = draft.ticks[item.ingredientId];
                draft.ticks[item.ingredientId] = {
                  quantity: cur?.quantity ?? item.quantity,
                  paidMinor: minor,
                };
                box.checked = true;
                persist();
              },
            );
            paid.placeholder = "Pagué";
            box.addEventListener("change", () => {
              if (box.checked) {
                draft.ticks[item.ingredientId] = {
                  quantity: parseDecimal(qty.value) ?? item.quantity,
                  paidMinor: parseMinor(paid.value),
                };
              } else {
                delete draft.ticks[item.ingredientId];
              }
              persist();
            });
            line.append(
              box,
              el("span", "in-list-name", item.name),
              qty,
              el("span", "t-secondary", item.unit),
              paid,
            );
            wrap.append(line);
          }
          return wrap;
        }),
      );
    }
    const text = whatsappText(groups, ctx.storeName(), dayLabel(ctx.today()));
    waLink.href = whatsappHref(text);
    waLink.hidden = groups.length === 0;
    pdfBtn.disabled = groups.length === 0 && draft.extras.length === 0;
  }

  function renderExtras(): void {
    extrasBox.replaceChildren(
      ...draft.extras.map((x, index) => {
        const line = el("div", "in-list-line");
        const del = el("button", "btn", "Quitar");
        del.type = "button";
        del.disabled = ctx.readOnly();
        del.addEventListener("click", () => {
          draft.extras.splice(index, 1);
          persist();
          renderExtras();
        });
        const paid = numberInput(
          x.paidMinor === null ? "" : moneyInput(x.paidMinor),
          `Pagué por ${x.name}`,
          (text) => {
            const minor = text.trim() === "" ? null : parseMinor(text);
            if (text.trim() !== "" && minor === null) {
              say("Escribe cuánto pagaste, por ejemplo 2,50.");
              return;
            }
            say("");
            x.paidMinor = minor;
            persist();
          },
        );
        paid.placeholder = "Pagué";
        line.append(
          el("span", "in-list-name", x.name),
          el("span", "num", `${formatQuantity(x.quantity)} ${x.unit}`),
          paid,
          del,
        );
        return line;
      }),
    );
  }

  function render(): void {
    openBtn.setAttribute("aria-expanded", String(open));
    section.hidden = !open;
    if (!open) return;
    title.textContent = `Lista de la compra · ${ctx.storeName()} · ${dayLabel(ctx.today())}`;
    buyBtn.disabled = ctx.readOnly();
    extraInput.disabled = ctx.readOnly();
    renderGroups();
    renderExtras();
  }

  openBtn.addEventListener("click", () => {
    open = !open;
    say("");
    void ensureDraft().then(render);
    render();
  });

  extraInput.addEventListener("change", () => {
    const written = parseWritten(extraInput.value);
    if (written === null) return;
    if (written.name === "") {
      say("Escribe qué compraste, por ejemplo «tomate 2 kg».");
      return;
    }
    const existing = ctx
      .ingredients()
      .find((i) => i.name.toLowerCase() === written.name.toLowerCase());
    const converted = toIngredientUnit(
      written.quantity ?? 1,
      written.unit,
      existing?.unit ?? null,
    );
    if (!converted || converted.quantity <= 0) {
      say(
        `${written.name} se compra por ${existing?.unit ?? "ud"}: escribe la cantidad en esa unidad.`,
      );
      return;
    }
    say("");
    draft.extras.push({
      name: existing?.name ?? written.name,
      quantity: converted.quantity,
      unit: converted.unit,
      paidMinor: null,
    });
    extraInput.value = "";
    persist();
    renderExtras();
  });

  pdfBtn.addEventListener("click", () => window.print());

  buyBtn.addEventListener("click", () => {
    say("");
    const tickIds = Object.keys(draft.ticks);
    if (tickIds.length === 0 && draft.extras.length === 0) {
      say("Marca lo que compraste, o escribe algo más que compraste.");
      return;
    }
    buyBtn.disabled = true;
    const snapshotTicks = tickIds.map((id) => [id, draft.ticks[id]!] as const);
    const snapshotExtras = [...draft.extras];
    void (async () => {
      try {
        const items: {
          ingredientId: string;
          quantity: number;
          totalMinor: number | null;
        }[] = snapshotTicks.map(([ingredientId, t]) => ({
          ingredientId,
          quantity: t.quantity,
          totalMinor: t.paidMinor,
        }));
        const known = [...ctx.ingredients()];
        for (const x of snapshotExtras) {
          let found = known.find(
            (i) => i.name.toLowerCase() === x.name.toLowerCase(),
          );
          if (!found) {
            found = await createIngredient({
              name: x.name,
              unit: x.unit,
              priceMinor: null,
              yieldPct: 100,
              buyAt: null,
            });
            known.push(found);
          }
          items.push({
            ingredientId: found.id,
            quantity: x.quantity,
            totalMinor: x.paidMinor,
          });
        }
        await savePurchases(items);
      } catch (err) {
        buyBtn.disabled = ctx.readOnly();
        if (classifyError(err).kind === "unauthorized") return;
        // El borrador no se toca: lo marcado sigue ahí para volver a intentarlo.
        say(`${errorText(err)} Lo que marcaste sigue aquí.`);
        return;
      }
      for (const [id] of snapshotTicks) delete draft.ticks[id];
      draft.extras = draft.extras.filter((x) => !snapshotExtras.includes(x));
      persist();
      buyBtn.disabled = ctx.readOnly();
      say("Hecho. Anotamos lo que compraste.");
      await ctx.reload();
    })();
  });

  void ensureDraft().then(render);
  return { render };
}
