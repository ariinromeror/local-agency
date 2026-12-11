import { chunk } from "@local-saas-engine/core/inventory-sheet";
import {
  priceToMinor,
  tidyCategory,
} from "@local-saas-engine/core/product-input";
import {
  deleteProducts,
  fetchTenantCatalog,
  importCatalog,
  type AdminProduct,
} from "./api";
import { initCategoryCard } from "./category-app";
import { categoryProblem } from "./category-view";
import { importErrorText, priceToText, rowErrorText } from "./inventory-view";
import {
  bulkEdit,
  categoriesOf,
  chunkSkus,
  deleteNeedsWord,
  deleteResultText,
  deleteSummaryText,
  droppedOffers,
  filterProducts,
  isSoldOut,
  page,
  type BulkChange,
} from "./product-list";
import { el } from "./ui";

const BATCH = 50;
const ALL = "";

function statusOf(p: AdminProduct): { text: string; color: string } {
  if (!p.active) return { text: "Oculto", color: "var(--color-ink-soft)" };
  if (isSoldOut(p)) return { text: "Agotado", color: "var(--color-danger)" };
  return { text: "Disponible", color: "var(--color-ok)" };
}

export async function initProductList(): Promise<void> {
  const id = new URLSearchParams(window.location.search).get("id");
  const errorBox = el<HTMLElement>("inv-error");
  if (!id || id.length < 10) {
    errorBox.textContent =
      "Falta el negocio. Vuelve a la lista y ábrelo desde ahí.";
    errorBox.classList.remove("hidden");
    return;
  }
  const tenantId: string = id;
  const q = encodeURIComponent(tenantId);
  el<HTMLAnchorElement>("inv-back").href = `/negocio/?id=${q}`;
  el<HTMLAnchorElement>("inv-bulk").href = `/carga/?id=${q}`;
  el<HTMLAnchorElement>("pl-table").href = `/inventario-tabla/?id=${q}`;

  const panel = el<HTMLElement>("pl-panel");
  const cards = el<HTMLElement>("pl-cards");
  const msg = el<HTMLElement>("pl-msg");
  const search = el<HTMLInputElement>("pl-search");
  const categorySel = el<HTMLSelectElement>("pl-category");
  const soldOut = el<HTMLInputElement>("pl-soldout");
  const hidden = el<HTMLInputElement>("pl-hidden");

  let products: AdminProduct[] = [];
  const picked = new Set<string>();
  let pages = 1;
  let busy = false;

  function say(text: string, ok: boolean | null): void {
    msg.textContent = text;
    msg.className =
      "mt-2 min-h-6 text-sm font-semibold " +
      (ok === null
        ? "text-[var(--color-ink-soft)]"
        : ok
          ? "text-[var(--color-ok)]"
          : "text-[var(--color-danger)]");
  }

  function filtered(): AdminProduct[] {
    return filterProducts(products, {
      text: search.value,
      category: categorySel.value === ALL ? null : categorySel.value,
      soldOut: soldOut.checked,
      hidden: hidden.checked,
    });
  }

  function paintCategories(): void {
    const names = categoriesOf(products);
    const current = categorySel.value;
    categorySel.replaceChildren(
      new Option("Todas", ALL),
      ...names.map((c) => new Option(c, c)),
    );
    categorySel.value = names.includes(current) ? current : ALL;
    el<HTMLDataListElement>("pl-categories").replaceChildren(
      ...names.map((c) => new Option(c)),
    );
  }

  function paintBar(): void {
    el<HTMLElement>("pl-bar").classList.toggle("hidden", picked.size === 0);
    el<HTMLElement>("pl-picked").textContent = String(picked.size);
  }

  function card(p: AdminProduct): HTMLElement {
    const li = document.createElement("li");
    li.className =
      "flex flex-col rounded-md border border-[var(--color-line)] bg-[var(--color-panel)]";

    const edit = document.createElement("button");
    edit.type = "button";
    edit.className = "block text-left";
    edit.setAttribute("aria-label", `Editar ${p.name}`);
    edit.addEventListener("click", () =>
      window.dispatchEvent(new CustomEvent("qc:edit", { detail: p })),
    );
    const photo = p.imageUrls[0];
    if (photo) {
      const img = document.createElement("img");
      img.src = photo;
      img.alt = "";
      img.loading = "lazy";
      img.className = "aspect-square w-full rounded-t-md object-cover";
      edit.append(img);
    } else {
      const none = document.createElement("div");
      none.className =
        "flex aspect-square w-full items-center justify-center rounded-t-md bg-[var(--color-accent-soft)] text-sm text-[var(--color-ink-soft)]";
      none.textContent = "Sin foto";
      edit.append(none);
    }
    li.append(edit);

    const body = document.createElement("div");
    body.className = "flex flex-1 flex-col gap-1 p-3 text-sm";
    const name = document.createElement("p");
    name.className = "font-semibold";
    name.textContent = p.name;
    const meta = document.createElement("p");
    meta.className = "text-[var(--color-ink-soft)]";
    meta.textContent = [p.sku, p.category].filter(Boolean).join(" · ");
    const price = document.createElement("p");
    if (p.salePriceMinor !== null) {
      const old = document.createElement("s");
      old.className = "mr-2 text-[var(--color-ink-soft)]";
      old.textContent = priceToText(p.priceMinor);
      price.append(old, priceToText(p.salePriceMinor));
    } else {
      price.textContent = priceToText(p.priceMinor);
    }
    const st = statusOf(p);
    const status = document.createElement("p");
    status.className = "flex items-center gap-2";
    const dot = document.createElement("span");
    dot.className = "inline-block size-2 rounded-full";
    dot.style.background = st.color;
    dot.setAttribute("aria-hidden", "true");
    status.append(dot, st.text);
    body.append(name, meta, price, status);

    const pick = document.createElement("label");
    pick.className =
      "mt-auto flex min-h-11 cursor-pointer items-center gap-2 border-t border-[var(--color-line)] px-3 text-sm";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "size-5";
    box.checked = picked.has(p.sku);
    box.setAttribute("aria-label", `Elegir ${p.name}`);
    box.addEventListener("change", () => {
      if (box.checked) picked.add(p.sku);
      else picked.delete(p.sku);
      paintBar();
    });
    pick.append(box, "Elegir");
    li.append(body, pick);
    return li;
  }

  function paint(): void {
    const all = filtered();
    const shown = page(all, pages);
    cards.replaceChildren(...shown.map(card));
    el<HTMLElement>("pl-count").textContent =
      all.length === products.length
        ? `${products.length} productos`
        : `${all.length} de ${products.length} productos`;
    el<HTMLElement>("pl-empty").classList.toggle("hidden", all.length > 0);
    el<HTMLElement>("pl-more").classList.toggle(
      "hidden",
      shown.length >= all.length,
    );
    el<HTMLButtonElement>("pl-pick-filter").textContent =
      `Elegir los ${all.length} del filtro`;
    paintBar();
  }

  async function load(): Promise<void> {
    const catalog = await fetchTenantCatalog(tenantId);
    products = catalog.products;
    // Lo elegido que ya no existe sale de la selección.
    const have = new Set(products.map((p) => p.sku));
    for (const sku of [...picked]) if (!have.has(sku)) picked.delete(sku);
    paintCategories();
    categories.paint();
    paint();
    window.dispatchEvent(new CustomEvent("qc:products", { detail: products }));
  }

  const categories = initCategoryCard({
    tenantId,
    products: () => products,
    reload: load,
    say,
  });

  async function applyBulk(
    change: BulkChange,
    done: (n: number) => string,
  ): Promise<void> {
    if (busy || picked.size === 0) return;
    busy = true;
    say("Guardando…", null);
    // La lista tal como estaba: sirve para contar las ofertas que se quitaron.
    const before = products;
    try {
      const skus = [...picked];
      const rows = bulkEdit(products, skus, change);
      for (const group of chunk(rows, BATCH)) {
        const result = await importCatalog(tenantId, group, false);
        const bad = result.rows.find((r) => r.status === "error");
        if (result.status !== "ok" || bad) {
          say(rowErrorText(bad?.error ?? "invalid_row"), false);
          return;
        }
      }
      picked.clear();
      await load();
      const lost =
        change.priceMinor === undefined
          ? []
          : droppedOffers(before, skus, change.priceMinor);
      say(
        done(rows.length) +
          (lost.length > 0
            ? ` Se quitó la oferta de ${lost.join(", ")} porque ya no era menor que el precio.`
            : ""),
        true,
      );
    } catch (e) {
      say(importErrorText(e instanceof Error ? e.message : ""), false);
    } finally {
      busy = false;
    }
  }

  const word = (n: number) => (n === 1 ? "1 producto" : `${n} productos`);

  el<HTMLButtonElement>("pl-hide").addEventListener("click", () =>
    applyBulk({ active: false }, (n) => `${word(n)} ocultos.`),
  );
  el<HTMLButtonElement>("pl-show").addEventListener("click", () =>
    applyBulk({ active: true }, (n) => `${word(n)} visibles.`),
  );
  el<HTMLButtonElement>("pl-apply-category").addEventListener("click", () => {
    const input = el<HTMLInputElement>("pl-new-category");
    const cat = tidyCategory(input.value, categoriesOf(products));
    const problem = categoryProblem(cat);
    if (problem) {
      say(problem, false);
      input.focus();
      return;
    }
    void applyBulk(
      { category: cat },
      (n) => `${word(n)} pasaron a «${cat}».`,
    ).then(() => {
      input.value = "";
    });
  });
  el<HTMLButtonElement>("pl-apply-price").addEventListener("click", () => {
    const input = el<HTMLInputElement>("pl-new-price");
    const minor = priceToMinor(input.value);
    if (minor === null || minor <= 0) {
      say(
        "Precio: escribe un número mayor que 0, por ejemplo 18 o 3,50.",
        false,
      );
      input.focus();
      return;
    }
    void applyBulk(
      { priceMinor: minor },
      (n) => `Precio cambiado en ${word(n)}.`,
    ).then(() => {
      input.value = "";
    });
  });
  const dialog = el<HTMLDialogElement>("pl-delete-dialog");
  const wordLabel = el<HTMLElement>("pl-delete-word-label");
  const wordInput = el<HTMLInputElement>("pl-delete-word");
  const confirmBtn = el<HTMLButtonElement>("pl-delete-confirm");
  const cancelBtn = el<HTMLButtonElement>("pl-delete-cancel");
  const dialogError = el<HTMLElement>("pl-delete-error");

  function needsWord(): boolean {
    return deleteNeedsWord(picked.size, products.length);
  }

  function paintDialog(): void {
    const n = picked.size;
    el<HTMLElement>("pl-delete-summary").textContent = deleteSummaryText(n);
    confirmBtn.textContent = `Borrar ${word(n)}`;
    wordLabel.classList.toggle("hidden", !needsWord());
    confirmBtn.disabled =
      busy ||
      n === 0 ||
      (needsWord() && wordInput.value.trim().toLowerCase() !== "borrar");
  }

  function dialogSay(text: string): void {
    dialogError.textContent = text;
    dialogError.classList.toggle("hidden", text === "");
  }

  el<HTMLButtonElement>("pl-delete").addEventListener("click", () => {
    if (busy || picked.size === 0) return;
    wordInput.value = "";
    dialogSay("");
    paintDialog();
    dialog.showModal();
    (needsWord() ? wordInput : cancelBtn).focus();
  });
  wordInput.addEventListener("input", paintDialog);
  cancelBtn.addEventListener("click", () => dialog.close());
  confirmBtn.addEventListener("click", async () => {
    if (busy || confirmBtn.disabled) return;
    busy = true;
    paintDialog();
    dialogSay("");
    let deleted = 0;
    let archived = 0;
    let touched = false;
    try {
      for (const batch of chunkSkus([...picked])) {
        const r = await deleteProducts(tenantId, batch);
        deleted += r.deleted;
        archived += r.archived;
        touched = true;
      }
      busy = false;
      picked.clear();
      dialog.close();
      await load();
      say(deleteResultText({ deleted, archived }), true);
    } catch (e) {
      busy = false;
      if (touched) await load().catch(() => undefined);
      dialogSay(importErrorText(e instanceof Error ? e.message : ""));
      paintDialog();
    }
  });

  el<HTMLButtonElement>("pl-pick-filter").addEventListener("click", () => {
    for (const p of filtered()) picked.add(p.sku);
    paint();
  });
  el<HTMLButtonElement>("pl-clear").addEventListener("click", () => {
    picked.clear();
    paint();
  });
  el<HTMLButtonElement>("pl-pick-all").addEventListener("click", () => {
    for (const p of page(filtered(), pages)) picked.add(p.sku);
    paint();
  });
  el<HTMLButtonElement>("pl-more").addEventListener("click", () => {
    pages++;
    paint();
  });
  for (const control of [search, categorySel, soldOut, hidden]) {
    control.addEventListener("input", () => {
      pages = 1;
      paint();
    });
  }
  window.addEventListener("qc:saved", () => {
    void load().catch(() => say("No se pudo recargar la lista.", false));
  });

  try {
    await load();
    panel.classList.remove("hidden");
  } catch (e) {
    errorBox.textContent = importErrorText(e instanceof Error ? e.message : "");
    errorBox.classList.remove("hidden");
  }
}
