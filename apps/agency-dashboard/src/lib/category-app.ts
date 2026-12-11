import { chunk } from "@local-saas-engine/core/inventory-sheet";
import { importCatalog, type AdminProduct } from "./api";
import { categoryCounts, categoryProblem, renameRows } from "./category-view";
import { importErrorText, rowErrorText } from "./inventory-view";
import { el } from "./ui";

const BATCH = 50;

type Hooks = {
  tenantId: string;
  /** La lista de productos tal como está ahora. */
  products: () => AdminProduct[];
  /** Vuelve a pedir la lista al servidor y la pinta. */
  reload: () => Promise<void>;
  say: (text: string, ok: boolean | null) => void;
};

type Mode = { kind: "rename" | "merge"; from: string };

const productsText = (n: number) => (n === 1 ? "1 producto" : `${n} productos`);

const BUTTON =
  "min-h-11 rounded-md border border-[var(--color-field-line)] px-3 text-sm font-semibold hover:border-[var(--color-ink)]";

/** Tarjeta «Categorías»: ver, renombrar y juntar. Una categoría existe mientras un producto la use. */
export function initCategoryCard(hooks: Hooks): { paint: () => void } {
  const list = el<HTMLElement>("cat-list");
  const dialog = el<HTMLDialogElement>("cat-dialog");
  const title = el<HTMLElement>("cat-dialog-title");
  const nameLabel = el<HTMLElement>("cat-name-label");
  const nameInput = el<HTMLInputElement>("cat-name");
  const targetLabel = el<HTMLElement>("cat-target-label");
  const targetSel = el<HTMLSelectElement>("cat-target");
  const error = el<HTMLElement>("cat-error");
  const confirm = el<HTMLButtonElement>("cat-confirm");
  const cancel = el<HTMLButtonElement>("cat-cancel");
  let mode: Mode | null = null;
  let busy = false;

  function dialogSay(text: string): void {
    error.textContent = text;
    error.classList.toggle("hidden", text === "");
  }

  function open(next: Mode, opener: HTMLElement): void {
    const others = categoryCounts(hooks.products()).filter(
      (c) => c.name !== next.from,
    );
    if (next.kind === "merge" && others.length === 0) {
      hooks.say("Para juntar hace falta otra categoría.", false);
      return;
    }
    mode = next;
    dialogSay("");
    const rename = next.kind === "rename";
    title.textContent = rename
      ? `Renombrar «${next.from}»`
      : `Juntar «${next.from}» con…`;
    nameLabel.classList.toggle("hidden", !rename);
    targetLabel.classList.toggle("hidden", rename);
    nameInput.value = rename ? next.from : "";
    targetSel.replaceChildren(...others.map((c) => new Option(c.name, c.name)));
    confirm.textContent = rename ? "Renombrar" : "Juntar";
    dialog.addEventListener("close", () => opener.focus(), { once: true });
    dialog.showModal();
    (rename ? nameInput : targetSel).focus();
    if (rename) nameInput.select();
  }

  async function apply(): Promise<void> {
    if (busy || !mode) return;
    const current = mode;
    const to = current.kind === "rename" ? nameInput.value : targetSel.value;
    const problem = categoryProblem(to);
    if (problem) {
      dialogSay(problem);
      (current.kind === "rename" ? nameInput : targetSel).focus();
      return;
    }
    const rows = renameRows(hooks.products(), current.from, to);
    if (rows.length === 0) {
      dialog.close();
      return;
    }
    const target = rows[0]?.category ?? to.trim();
    busy = true;
    confirm.disabled = true;
    dialogSay("");
    let touched = false;
    try {
      for (const group of chunk(rows, BATCH)) {
        const result = await importCatalog(hooks.tenantId, group, false);
        touched = true;
        const bad = result.rows.find((r) => r.status === "error");
        if (result.status !== "ok" || bad) {
          dialogSay(rowErrorText(bad?.error ?? "invalid_row"));
          return;
        }
      }
      dialog.close();
      await hooks.reload();
      hooks.say(
        `${productsText(rows.length)} ${
          rows.length === 1
            ? current.kind === "rename"
              ? "ahora está en"
              : "pasó a"
            : current.kind === "rename"
              ? "ahora están en"
              : "pasaron a"
        } «${target}».`,
        true,
      );
    } catch (e) {
      dialogSay(importErrorText(e instanceof Error ? e.message : ""));
    } finally {
      busy = false;
      confirm.disabled = false;
      // Si algo cambió a medias, la lista se vuelve a pedir para no mostrar datos viejos.
      if (touched && dialog.open) await hooks.reload().catch(() => undefined);
    }
  }

  confirm.addEventListener("click", () => void apply());
  nameInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void apply();
    }
  });
  cancel.addEventListener("click", () => dialog.close());

  function paint(): void {
    const counts = categoryCounts(hooks.products());
    el<HTMLElement>("cat-summary").textContent =
      counts.length === 0 ? "Categorías" : `Categorías (${counts.length})`;
    list.replaceChildren(
      ...counts.map((c) => {
        const li = document.createElement("li");
        li.className =
          "flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-line)] py-2";
        const label = document.createElement("span");
        label.className = "text-sm";
        const name = document.createElement("strong");
        name.textContent = c.name;
        label.append(name, ` · ${productsText(c.count)}`);
        const actions = document.createElement("span");
        actions.className = "flex gap-2";
        const rename = document.createElement("button");
        rename.type = "button";
        rename.className = BUTTON;
        rename.textContent = "Renombrar";
        rename.setAttribute("aria-label", `Renombrar ${c.name}`);
        rename.addEventListener("click", () =>
          open({ kind: "rename", from: c.name }, rename),
        );
        const merge = document.createElement("button");
        merge.type = "button";
        merge.className = BUTTON;
        merge.textContent = "Juntar con…";
        merge.setAttribute("aria-label", `Juntar ${c.name} con otra categoría`);
        merge.addEventListener("click", () =>
          open({ kind: "merge", from: c.name }, merge),
        );
        actions.append(rename, merge);
        li.append(label, actions);
        return li;
      }),
    );
    el<HTMLElement>("cat-empty").classList.toggle("hidden", counts.length > 0);
  }

  return { paint };
}
