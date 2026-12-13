import { apiErrorText, OwnerApiError } from "./api";
import {
  currentMonth,
  dayInMonth,
  defaultDay,
  monthTitle,
  shiftMonth,
  type ExpenseKind,
} from "./gastos-calc";
import {
  createExpense,
  deleteExpense,
  expensesPath,
  expensesSummaryPath,
  updateExpense,
  type Expense,
  type ExpenseSummary,
} from "./gastos-data";
import { expenseText, shareText, summaryRows } from "./gastos-view";
import {
  applyFailure,
  byId,
  classifyError,
  el,
  initBands,
  loadScreen,
  type Flags,
} from "./panel-common";
import { moneyInput, parseMinor, signedMoney } from "./platos-calc";
import { VERDICTS_PATH, type Verdicts } from "./platos-data";
import { cachedGet } from "./read-cache";

/** Texto de un fallo al guardar o borrar: el «message» del servidor si lo trae. */
function saveErrorText(err: unknown): string {
  if (err instanceof OwnerApiError) {
    return err.serverMessage ?? apiErrorText(err.code);
  }
  return apiErrorText("request_failed");
}

/** Pantalla Gastos: gastos del mes, total por tipo y total general. */
export async function initGastos(): Promise<void> {
  const status = byId("ga-status");
  const content = byId("ga-content");
  const list = byId("ga-list");
  const empty = byId("ga-empty");
  const summaryBox = byId("ga-summary");
  const newBtn = byId<HTMLButtonElement>("ga-new");
  const prev = byId<HTMLButtonElement>("ga-prev");
  const next = byId<HTMLButtonElement>("ga-next");

  let month = currentMonth(new Date());
  let expenses: Expense[] = [];
  let summary: ExpenseSummary | null = null;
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
        : "No pudimos cargar tus gastos.";
    newBtn.disabled = flags.readOnly;
    byId("ga-month").textContent = monthTitle(month);
    empty.hidden = expenses.length > 0;
    list.replaceChildren(
      ...expenses.map((e) => {
        const li = el("li");
        const b = el(
          "button",
          "block min-h-11 w-full px-4 py-3 text-left hover:bg-[var(--color-paper)]",
          expenseText(e, currency),
        );
        b.type = "button";
        b.addEventListener("click", () => openExpense(e));
        li.append(b);
        return li;
      }),
    );
    byId("ga-total").textContent = summary
      ? signedMoney(summary.totalMinor, currency)
      : "";
    const share = verdicts
      ? shareText(verdicts.fixedCostsMinor, verdicts.dishesPerMonth, currency)
      : null;
    byId("ga-share").textContent = share ?? "";
    byId("ga-ask").hidden = !(verdicts && share === null);
    summaryBox.replaceChildren(
      ...(summary ? summaryRows(summary, currency) : []).map((row, i, all) => {
        const last = i === all.length - 1;
        const div = el(
          "div",
          `flex items-center justify-between gap-3${last ? " border-t border-[var(--color-line)] pt-2 font-semibold" : ""}`,
        );
        div.append(el("dt", "t-body", row.label), el("dd", "num", row.value));
        return div;
      }),
    );
  }

  async function load(): Promise<void> {
    attempted = true;
    const asked = month;
    try {
      // La frase del reparto es un extra: si falla, los gastos se muestran igual.
      const extra = cachedGet<Verdicts>(
        VERDICTS_PATH,
        (ver) => {
          verdicts = ver;
          render();
        },
        undefined,
        { ignoreStored: loaded },
      ).catch(() => {});
      const allFresh = await loadScreen<
        [{ month: string; expenses: Expense[] }, ExpenseSummary]
      >(
        [expensesPath(asked), expensesSummaryPath(asked)],
        (me, [list, sum], fresh) => {
          if (asked !== month) return; // el dueño ya cambió de mes
          expenses = list.expenses;
          summary = sum;
          currency = me.tenant.currency;
          flags.blocked = false;
          flags.readOnly = me.readOnly;
          loaded = true;
          if (fresh) bands.setError(null);
          render();
        },
        loaded,
      );
      await extra;
      if (asked !== month) return;
      flags.offline = !allFresh;
    } catch (err) {
      const failure = classifyError(err);
      if (failure.kind === "unauthorized") return;
      if (applyFailure(failure, flags, bands).clearData) {
        expenses = [];
        summary = null;
        verdicts = null;
      }
    } finally {
      render();
    }
  }

  function goTo(step: 1 | -1): void {
    month = shiftMonth(month, step);
    expenses = [];
    summary = null;
    render();
    void load();
  }
  prev.addEventListener("click", () => goTo(-1));
  next.addEventListener("click", () => goTo(1));

  // ------------------------------------------------------------------ gasto
  const dialog = byId<HTMLDialogElement>("ga-dialog");
  const kind = byId<HTMLInputElement>("ga-kind");
  const kindButtons = Array.from(
    document.querySelectorAll<HTMLButtonElement>("button[data-kind]"),
  );
  function setKind(value: string): void {
    kind.value = value;
    for (const b of kindButtons) {
      b.setAttribute("aria-pressed", String(b.dataset["kind"] === value));
      b.classList.toggle("btn-primary", b.dataset["kind"] === value);
    }
  }
  for (const b of kindButtons) {
    b.addEventListener("click", () => setKind(b.dataset["kind"] ?? "luz"));
  }
  const amount = byId<HTMLInputElement>("ga-amount");
  const date = byId<HTMLInputElement>("ga-date");
  const note = byId<HTMLInputElement>("ga-note");
  const error = byId("ga-error");
  const confirm = byId("ga-confirm");
  const del = byId<HTMLButtonElement>("ga-delete");
  const save = byId<HTMLButtonElement>("ga-save");
  let editing: Expense | null = null;

  function showError(text: string): void {
    error.textContent = text;
    error.hidden = false;
  }

  function openExpense(e: Expense | null): void {
    editing = e;
    byId("ga-title").textContent = e ? "Editar gasto" : "Nuevo gasto";
    setKind(e?.kind ?? "luz");
    amount.value = e ? moneyInput(e.amountMinor) : "";
    date.value = e?.spentOn ?? defaultDay(month, new Date());
    note.value = e?.note ?? "";
    error.hidden = true;
    confirm.hidden = true;
    del.hidden = e === null || flags.readOnly;
    save.disabled = flags.readOnly;
    dialog.showModal();
  }

  async function run(action: () => Promise<unknown>): Promise<void> {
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
      showError(saveErrorText(err));
      return;
    }
    dialog.close();
    await load();
  }

  newBtn.addEventListener("click", () => openExpense(null));
  byId("ga-close").addEventListener("click", () => dialog.close());
  byId("ga-cancel").addEventListener("click", () => dialog.close());
  del.addEventListener("click", () => {
    confirm.hidden = false;
  });
  byId("ga-confirm-no").addEventListener("click", () => {
    confirm.hidden = true;
  });
  byId("ga-confirm-yes").addEventListener("click", () => {
    if (!editing) return;
    const id = editing.id;
    confirm.hidden = true;
    void run(() => deleteExpense(id));
  });
  byId<HTMLFormElement>("ga-form").addEventListener("submit", (event) => {
    event.preventDefault();
    const amountMinor = parseMinor(amount.value);
    if (amountMinor === null || amountMinor <= 0) {
      return showError("Escribe el importe con números (por ejemplo 45,80).");
    }
    if (!dayInMonth(date.value, month)) {
      return showError(
        `La fecha debe ser de ${monthTitle(month)}. Cambia de mes arriba si es otro.`,
      );
    }
    const body = {
      kind: kind.value as ExpenseKind,
      amountMinor,
      spentOn: date.value,
      note: note.value.trim() === "" ? null : note.value.trim(),
    };
    const id = editing?.id;
    void run(() => (id ? updateExpense(id, body) : createExpense(body)));
  });

  window.addEventListener("offline", () => {
    flags.offline = true;
    render();
  });
  render();
  await load();
}
