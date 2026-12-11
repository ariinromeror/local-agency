import { PhotoError } from "@local-saas-engine/core/photo";
import {
  buildProductBody,
  gridTotals,
  validateForm,
  variantGrid,
  type FormValues,
} from "@local-saas-engine/core/product-form";
import {
  COLOR_LIMITS,
  PRODUCT_LIMITS,
  SIZE_CHOICES,
  variantKey,
  type ProductField,
} from "@local-saas-engine/core/product-input";
import {
  SIZE_LIMITS,
  addSize,
  sizeRange,
  sortSizes,
  type AddSizeError,
} from "@local-saas-engine/core/sizes";
import {
  fetchTenantCatalog,
  importCatalog,
  uploadCatalogPhoto,
  type AdminProduct,
} from "./api";
import { importErrorText, rowErrorText } from "./inventory-view";
import {
  clearDraft,
  duplicateOf,
  emptyForm,
  loadDraft,
  nextBlank,
  productToForm,
  saveDraft,
  toImportRow,
} from "./quick-capture";
import { uploadErrorText } from "./bulk-view";
import { el } from "./ui";

const DRAFT_WAIT_MS = 500;
const NEW_CATEGORY = "__new__";

const FIELD_FOCUS: Record<ProductField, string> = {
  name: "qc-name",
  price: "qc-price",
  sale_price: "qc-sale",
  low_stock: "qc-low",
  category: "qc-category",
  photo: "qc-add-photos",
  photo_count: "qc-add-photos",
  stock: "qc-stock",
  option_stock: "qc-grid-body",
  color: "qc-color-input",
  size: "qc-size-input",
};

const FIELD_TEXT: Record<ProductField, string> = {
  name: "Nombre: obligatorio, hasta 120 letras.",
  price: "Precio: escribe un número mayor que 0, por ejemplo 18 o 3,50.",
  sale_price: "Oferta: tiene que ser menor que el precio, o déjala vacía.",
  low_stock: "Aviso: un número entero desde 1, o déjalo vacío.",
  category: "Categoría: obligatoria, hasta 40 letras.",
  photo: "Foto: agrega al menos una.",
  photo_count: `Fotos: máximo ${PRODUCT_LIMITS.photosMax} por producto.`,
  stock: "Cantidad: un número entero, o marca «No controlar la cantidad».",
  option_stock: "Cantidades: escribe un número en cada casilla (0 = agotado).",
  color: "Colores: hasta 10, cada uno de 1 a 20 letras y sin repetir.",
  size: `Tallas: hasta ${SIZE_LIMITS.max}, cada una de 1 a ${SIZE_LIMITS.nameMax} letras y sin repetir.`,
};

const SIZE_ERROR_TEXT: Record<AddSizeError, string> = {
  empty: "Escribe una talla.",
  too_long: `La talla puede tener hasta ${SIZE_LIMITS.nameMax} letras.`,
  repeated: "Esa talla ya está.",
  too_many: `Máximo ${SIZE_LIMITS.max} tallas`,
};

const INPUT_CLASS =
  "min-h-11 w-16 rounded-md border border-[var(--color-field-line)] px-2 text-center";

export async function initQuickCapture(): Promise<void> {
  const id = new URLSearchParams(window.location.search).get("id");
  if (!id || id.length < 10) return;
  const tenantId: string = id;

  const panel = el<HTMLElement>("qc-panel");
  const form = el<HTMLFormElement>("qc-form");
  const msg = el<HTMLElement>("qc-msg");
  const saveBtn = el<HTMLButtonElement>("qc-save");

  let values: FormValues = emptyForm();
  let manualSku = "";
  let knownCategories: string[] = [];
  /** El cuadro de «categoría nueva» está a la vista. */
  let newCategory = false;
  /** Fotos subiendo o guardando: el botón espera. */
  let busy = 0;
  let draftTimer: number | undefined;
  /** El último producto guardado: de ahí sale la copia si el formulario está vacío. */
  let lastSaved: FormValues | null = null;
  /**
   * Editando un producto que ya existe (se abrió desde las tarjetas). Lo que había en pantalla
   * queda guardado aparte y vuelve al terminar; mientras tanto no se toca el borrador.
   */
  let editing: {
    sku: string;
    updatedAt: string;
    initial: FormValues;
    stash: FormValues;
    stashSku: string;
  } | null = null;

  function say(text: string, ok: boolean | null): void {
    msg.textContent = text;
    msg.className =
      "mt-3 min-h-6 text-sm font-semibold " +
      (ok === null
        ? "text-[var(--color-ink-soft)]"
        : ok
          ? "text-[var(--color-ok)]"
          : "text-[var(--color-danger)]");
  }

  // ---- Borrador -----------------------------------------------------------------------------

  function scheduleDraft(): void {
    window.clearTimeout(draftTimer);
    draftTimer = window.setTimeout(() => {
      try {
        saveDraft(localStorage, tenantId, values);
      } catch {
        /* sin espacio o sin permiso: el borrador es una comodidad, no un requisito */
      }
    }, DRAFT_WAIT_MS);
  }

  function changed(): void {
    if (editing) return;
    scheduleDraft();
  }

  // ---- Lectura y pintado --------------------------------------------------------------------

  const text = (id: string) => el<HTMLInputElement>(id);

  function readTextFields(): void {
    values.name = text("qc-name").value;
    values.price = text("qc-price").value;
    values.salePrice = text("qc-sale").value;
    values.category = text("qc-category").value;
    values.description = el<HTMLTextAreaElement>("qc-description").value;
    values.lowStockAlert = text("qc-low").value;
    values.stock = text("qc-stock").value;
    values.noStockControl = text("qc-nostock").checked;
    manualSku = text("qc-sku").value;
  }

  /** Pinta el selector de categoría: las del negocio, «+ Nueva categoría…» y el cuadro si hace falta. */
  function paintCategoryField(): void {
    const select = el<HTMLSelectElement>("qc-category-select");
    select.replaceChildren(
      new Option("Elige una categoría", ""),
      ...knownCategories.map((c) => new Option(c, c)),
      new Option("+ Nueva categoría…", NEW_CATEGORY),
    );
    const typed = values.category.replace(/\s+/g, " ").trim().toLowerCase();
    const match = knownCategories.find((c) => c.toLowerCase() === typed);
    select.value = newCategory ? NEW_CATEGORY : (match ?? "");
    el<HTMLElement>("qc-category-new").classList.toggle("hidden", !newCategory);
  }

  /** Al abrir un producto o recuperar un borrador: una categoría que no existe se muestra como nueva. */
  function syncCategoryMode(): void {
    const typed = values.category.replace(/\s+/g, " ").trim().toLowerCase();
    newCategory =
      typed !== "" && !knownCategories.some((c) => c.toLowerCase() === typed);
    paintCategoryField();
  }

  function paintCategoryHint(): void {
    const typed = values.category.replace(/\s+/g, " ").trim();
    const hint = el<HTMLElement>("qc-category-hint");
    const exists = knownCategories.some(
      (c) => c.toLowerCase() === typed.toLowerCase(),
    );
    hint.textContent =
      typed === "" || exists ? "" : `Crear la categoría «${typed}»`;
  }

  function paintPhotos(): void {
    const list = el<HTMLElement>("qc-photos");
    list.replaceChildren(
      ...values.imageUrls.map((url, i) => {
        const li = document.createElement("li");
        li.className =
          "rounded-md border border-[var(--color-line)] p-2 text-sm";
        const img = document.createElement("img");
        img.src = url;
        img.alt = `Foto ${i + 1}${i === 0 ? " (portada)" : ""}`;
        img.className = "aspect-square w-full rounded object-cover";
        li.append(img);
        if (values.colors.length > 0) {
          const label = document.createElement("label");
          label.className = "mt-2 block text-xs font-semibold";
          label.textContent = `Color de la foto ${i + 1}`;
          const select = document.createElement("select");
          select.className =
            "mt-1 min-h-11 w-full rounded-md border border-[var(--color-field-line)] px-2 font-normal";
          const all = new Option("Todos los colores", "");
          select.append(all);
          for (const c of values.colors) select.append(new Option(c, c));
          select.value = values.imageColors[url] ?? "";
          select.addEventListener("change", () => {
            if (select.value === "") delete values.imageColors[url];
            else values.imageColors[url] = select.value;
            changed();
          });
          label.append(select);
          li.append(label);
        }
        const row = document.createElement("div");
        row.className = "mt-2 flex gap-1";
        const mk = (
          label: string,
          aria: string,
          run: () => void,
          off = false,
        ) => {
          const b = document.createElement("button");
          b.type = "button";
          b.textContent = label;
          b.setAttribute("aria-label", aria);
          b.disabled = off;
          b.className =
            "min-h-11 min-w-11 rounded-md border border-[var(--color-field-line)] px-2 text-sm font-semibold hover:border-[var(--color-ink)] disabled:opacity-40";
          b.addEventListener("click", run);
          return b;
        };
        row.append(
          mk(
            "←",
            `Mover la foto ${i + 1} antes`,
            () => movePhoto(i, -1),
            i === 0,
          ),
          mk(
            "→",
            `Mover la foto ${i + 1} después`,
            () => movePhoto(i, 1),
            i === values.imageUrls.length - 1,
          ),
          mk("Quitar", `Quitar la foto ${i + 1}`, () => removePhoto(i)),
        );
        li.append(row);
        return li;
      }),
    );
  }

  function movePhoto(i: number, by: number): void {
    const j = i + by;
    if (j < 0 || j >= values.imageUrls.length) return;
    const urls = [...values.imageUrls];
    [urls[i], urls[j]] = [urls[j]!, urls[i]!];
    values.imageUrls = urls;
    paintPhotos();
    changed();
  }

  function removePhoto(i: number): void {
    const url = values.imageUrls[i];
    values.imageUrls = values.imageUrls.filter((_, k) => k !== i);
    if (url) delete values.imageColors[url];
    paintPhotos();
    changed();
  }

  function paintColors(): void {
    el<HTMLElement>("qc-colors").replaceChildren(
      ...values.colors.map((c) => {
        const li = document.createElement("li");
        li.className =
          "flex items-center gap-1 rounded-md border border-[var(--color-field-line)] pl-3 text-sm";
        li.append(c);
        const x = document.createElement("button");
        x.type = "button";
        x.textContent = "×";
        x.setAttribute("aria-label", `Quitar el color ${c}`);
        x.className = "min-h-11 min-w-11 text-base font-semibold";
        x.addEventListener("click", () => removeColor(c));
        li.append(x);
        return li;
      }),
    );
  }

  function addColor(): boolean {
    const input = text("qc-color-input");
    const name = input.value.replace(/\s+/g, " ").trim();
    if (name === "") return false;
    const dup = values.colors.some(
      (c) => c.toLowerCase() === name.toLowerCase(),
    );
    if (
      dup ||
      name.length > COLOR_LIMITS.nameMax ||
      values.colors.length >= COLOR_LIMITS.max
    ) {
      say(FIELD_TEXT.color, false);
      return true;
    }
    values.colors = [...values.colors, name];
    input.value = "";
    say("", null);
    repaintVariants();
    changed();
    return true;
  }

  function removeColor(color: string): void {
    values.colors = values.colors.filter((c) => c !== color);
    for (const [url, c] of Object.entries(values.imageColors)) {
      if (c === color) delete values.imageColors[url];
    }
    repaintVariants();
    text("qc-color-input").focus();
    changed();
  }

  function sizeMsg(textValue: string): void {
    el<HTMLElement>("qc-size-msg").textContent = textValue;
  }

  /** Cambia las tallas y repinta la tablita; las casillas y los chips se repintan sin tocar el foco. */
  function setSizes(next: string[]): void {
    values.sizes = sortSizes(next);
    paintSizeControls();
    paintGrid();
    changed();
  }

  function paintSizeControls(): void {
    for (const box of document.querySelectorAll<HTMLInputElement>(
      "#qc-sizes input[type=checkbox]",
    )) {
      box.checked = values.sizes.includes(box.value);
    }
    paintSizeChips();
  }

  function paintSizeChips(): void {
    el<HTMLElement>("qc-size-chips").replaceChildren(
      ...values.sizes.map((size) => {
        const li = document.createElement("li");
        li.className =
          "flex items-center gap-1 rounded-md border border-[var(--color-field-line)] pl-3 text-sm";
        li.append(size);
        const x = document.createElement("button");
        x.type = "button";
        x.textContent = "×";
        x.setAttribute("aria-label", `Quitar la talla ${size}`);
        x.className = "min-h-11 min-w-11 text-base font-semibold";
        x.addEventListener("click", () => removeSize(size));
        li.append(x);
        return li;
      }),
    );
    el<HTMLElement>("qc-size-note").classList.toggle(
      "hidden",
      values.sizes.length === 0,
    );
  }

  function removeSize(size: string): void {
    for (const key of Object.keys(values.optionStock)) {
      if (key === size || key.endsWith(`|${size}`)) {
        delete values.optionStock[key];
      }
    }
    sizeMsg("");
    setSizes(values.sizes.filter((s) => s !== size));
    text("qc-size-input").focus();
  }

  /** Agrega la talla escrita; true si había algo escrito (con o sin error). */
  function addSizeFromInput(): boolean {
    const input = text("qc-size-input");
    if (input.value.trim() === "") return false;
    const out = addSize(values.sizes, input.value);
    if (out.error) {
      sizeMsg(SIZE_ERROR_TEXT[out.error]);
      return true;
    }
    input.value = "";
    sizeMsg("");
    setSizes(out.sizes);
    return true;
  }

  function addSizeRange(): void {
    const from = Number(text("qc-size-from").value.trim());
    const to = Number(text("qc-size-to").value.trim());
    const range = sizeRange(from, to);
    if (range.length === 0) {
      sizeMsg(
        `Escribe dos números enteros, de menor a mayor (hasta ${SIZE_LIMITS.max} tallas).`,
      );
      return;
    }
    let next = values.sizes;
    for (const size of range) {
      const out = addSize(next, size);
      if (out.error === "too_many") {
        sizeMsg(SIZE_ERROR_TEXT.too_many);
        return;
      }
      next = out.sizes;
    }
    text("qc-size-from").value = "";
    text("qc-size-to").value = "";
    sizeMsg("");
    setSizes(next);
  }

  function paintSizes(): void {
    el<HTMLElement>("qc-sizes").replaceChildren(
      ...SIZE_CHOICES.map((size) => {
        const label = document.createElement("label");
        label.className =
          "flex min-h-11 cursor-pointer items-center gap-2 rounded-md border border-[var(--color-field-line)] px-3 text-sm font-semibold";
        const box = document.createElement("input");
        box.type = "checkbox";
        box.value = size;
        box.className = "size-5";
        box.checked = values.sizes.includes(size);
        box.addEventListener("change", () => {
          if (box.checked) {
            const out = addSize(values.sizes, size);
            if (out.error) {
              box.checked = false;
              sizeMsg(SIZE_ERROR_TEXT[out.error]);
              return;
            }
            sizeMsg("");
            setSizes(out.sizes);
          } else {
            removeSize(size);
          }
        });
        label.append(box, size);
        return label;
      }),
    );
    paintSizeChips();
  }

  function paintGrid(): void {
    const { rows, cols } = variantGrid(values);
    const hasVariants = values.colors.length > 0 || values.sizes.length > 0;
    el<HTMLElement>("qc-stock-grid").classList.toggle("hidden", !hasVariants);
    el<HTMLElement>("qc-stock-single").classList.toggle("hidden", hasVariants);
    if (!hasVariants) return;
    const head = el<HTMLElement>("qc-grid-head");
    const body = el<HTMLElement>("qc-grid-body");
    const headRow = document.createElement("tr");
    headRow.append(document.createElement("th"));
    for (const col of cols) {
      const th = document.createElement("th");
      th.scope = "col";
      th.className = "px-1 pb-1 text-center font-semibold";
      th.textContent = col ?? "Cantidad";
      headRow.append(th);
    }
    head.replaceChildren(headRow);
    body.replaceChildren(
      ...rows.map((row) => {
        const tr = document.createElement("tr");
        const th = document.createElement("th");
        th.scope = "row";
        th.className = "pr-2 text-left font-semibold";
        th.textContent = row ?? "Cantidad";
        tr.append(th);
        for (const col of cols) {
          const key = variantKey(row, col);
          const td = document.createElement("td");
          td.className = "p-1";
          const input = document.createElement("input");
          input.type = "text";
          input.inputMode = "numeric";
          input.autocomplete = "off";
          input.className = INPUT_CLASS;
          input.value = values.optionStock[key] ?? "";
          input.setAttribute(
            "aria-label",
            `Cantidad ${[row, col].filter(Boolean).join(" ")}`.trim(),
          );
          input.addEventListener("input", () => {
            values.optionStock[key] = input.value;
            paintTotal();
            changed();
          });
          td.append(input);
          tr.append(td);
        }
        return tr;
      }),
    );
    paintTotal();
  }

  function paintTotal(): void {
    el<HTMLElement>("qc-grid-total").textContent =
      `Total: ${gridTotals(values).total}`;
  }

  function repaintVariants(): void {
    paintColors();
    paintSizes();
    paintGrid();
    paintPhotos();
  }

  function paintAll(): void {
    text("qc-name").value = values.name;
    text("qc-price").value = values.price;
    text("qc-sale").value = values.salePrice;
    text("qc-category").value = values.category;
    el<HTMLTextAreaElement>("qc-description").value = values.description;
    text("qc-low").value = values.lowStockAlert;
    text("qc-stock").value = values.stock;
    text("qc-nostock").checked = values.noStockControl;
    text("qc-sku").value = manualSku;
    el<HTMLElement>("qc-sku-manual").classList.toggle(
      "hidden",
      editing !== null || manualSku === "",
    );
    el<HTMLElement>("qc-sku-auto").classList.toggle("hidden", editing !== null);
    const banner = el<HTMLElement>("qc-editing");
    banner.classList.toggle("hidden", editing === null);
    banner.classList.toggle("flex", editing !== null);
    el<HTMLElement>("qc-editing-sku").textContent = editing?.sku ?? "";
    saveBtn.textContent = editing ? "Guardar cambios ⏎" : "Guardar y seguir ⏎";
    syncCategoryMode();
    paintCategoryHint();
    repaintVariants();
  }

  // ---- Fotos --------------------------------------------------------------------------------

  async function addFiles(files: File[]): Promise<void> {
    const note = el<HTMLElement>("qc-photo-note");
    note.textContent = "";
    const images = files.filter(
      (f) => f.type.startsWith("image/") || /\.(heic|heif)$/i.test(f.name),
    );
    const room = PRODUCT_LIMITS.photosMax - values.imageUrls.length;
    if (images.length > room) {
      note.textContent = `Máximo ${PRODUCT_LIMITS.photosMax} fotos por producto: se subirán ${Math.max(room, 0)}.`;
    }
    const problems: string[] = [];
    busy++;
    saveBtn.disabled = true;
    for (const file of images.slice(0, Math.max(room, 0))) {
      try {
        say(`Subiendo ${file.name}…`, null);
        values.imageUrls = [
          ...values.imageUrls,
          await uploadCatalogPhoto(tenantId, file),
        ];
        paintPhotos();
        changed();
      } catch (e) {
        if (e instanceof PhotoError) {
          problems.push(
            e.reason === "too_large"
              ? `${file.name}: pesa demasiado, prueba con otra.`
              : `${file.name}: no se pudo leer, pídela en JPG.`,
          );
        } else {
          const code = e instanceof Error ? e.message : "upload_failed";
          problems.push(`${file.name}: ${uploadErrorText(code)}`);
          if (code === "photo_quota_reached") break;
        }
      }
    }
    busy--;
    saveBtn.disabled = busy > 0;
    say("", null);
    if (problems.length > 0) note.textContent = problems.join(" ");
  }

  // ---- Guardar ------------------------------------------------------------------------------

  function focusField(field: ProductField): void {
    const target = document.getElementById(FIELD_FOCUS[field]);
    if (!target) return;
    const inner =
      target.tagName === "TBODY"
        ? target.querySelector<HTMLElement>("input")
        : target;
    inner?.focus();
  }

  async function save(after: "next" | "copy" = "next"): Promise<void> {
    if (busy > 0) return;
    readTextFields();
    if (!addColorPending() || !addSizePending()) return;
    const problem = validateForm(values);
    if (problem) {
      say(FIELD_TEXT[problem], false);
      focusField(problem);
      return;
    }
    const variantsKey = (v: FormValues) =>
      JSON.stringify([v.colors, v.sizes, v.optionStock]);
    const edit = editing;
    const body = buildProductBody(
      values,
      edit
        ? {
            // Solo se mandan las cantidades si la persona las tocó: no pisa ventas hechas mientras editaba.
            stockChanged:
              values.stock !== edit.initial.stock ||
              values.noStockControl !== edit.initial.noStockControl,
            optionStockChanged:
              variantsKey(values) !== variantsKey(edit.initial),
          }
        : { stockChanged: true, optionStockChanged: true },
      edit ? edit.updatedAt : null,
      knownCategories,
    );
    busy++;
    saveBtn.disabled = true;
    say("Guardando…", null);
    try {
      const result = await importCatalog(
        tenantId,
        [toImportRow(body, edit ? edit.sku : manualSku)],
        false,
      );
      const row = result.rows[0];
      if (result.status !== "ok" || !row || row.status === "error") {
        const code = row?.error ?? "invalid_row";
        say(rowErrorText(code), false);
        return;
      }
      const saved = values;
      if (!knownCategories.includes(body.category)) {
        knownCategories = [...knownCategories, body.category];
        paintCategoryList();
      }
      if (edit) {
        editing = null;
        values = edit.stash;
        manualSku = edit.stashSku;
        paintAll();
        say(`Guardado: ${saved.name.trim()} (${edit.sku}).`, true);
        window.dispatchEvent(new CustomEvent("qc:saved"));
        return;
      }
      lastSaved = saved;
      values = after === "copy" ? duplicateOf(saved) : nextBlank(saved);
      manualSku = "";
      window.clearTimeout(draftTimer);
      try {
        clearDraft(localStorage, tenantId);
      } catch {
        /* ver scheduleDraft */
      }
      paintAll();
      say(
        `Guardado: ${saved.name.trim()}${row.sku ? ` (${row.sku})` : ""}. Siguiente producto.`,
        true,
      );
      window.dispatchEvent(new CustomEvent("qc:saved"));
      text("qc-name").focus();
    } catch (e) {
      const code = e instanceof Error ? e.message : "";
      say(importErrorText(code), false);
    } finally {
      busy--;
      saveBtn.disabled = busy > 0;
    }
  }

  /** Un color escrito pero sin «+»: se agrega antes de guardar para no perderlo. */
  function addColorPending(): boolean {
    const pending = text("qc-color-input").value.trim();
    if (pending === "") return true;
    addColor();
    return text("qc-color-input").value === "";
  }

  /** Una talla escrita pero sin «+»: se agrega antes de guardar para no perderla. */
  function addSizePending(): boolean {
    if (text("qc-size-input").value.trim() === "") return true;
    addSizeFromInput();
    return text("qc-size-input").value === "";
  }

  function paintCategoryList(): void {
    paintCategoryField();
  }

  el<HTMLSelectElement>("qc-category-select").addEventListener(
    "change",
    (e) => {
      const picked = (e.target as HTMLSelectElement).value;
      newCategory = picked === NEW_CATEGORY;
      values.category = newCategory ? "" : picked;
      text("qc-category").value = values.category;
      paintCategoryField();
      paintCategoryHint();
      changed();
      if (newCategory) text("qc-category").focus();
    },
  );

  // ---- Eventos ------------------------------------------------------------------------------

  for (const field of [
    "qc-name",
    "qc-price",
    "qc-sale",
    "qc-category",
    "qc-description",
    "qc-low",
    "qc-stock",
    "qc-nostock",
    "qc-sku",
  ]) {
    el<HTMLElement>(field).addEventListener("input", () => {
      readTextFields();
      if (field === "qc-category") paintCategoryHint();
      changed();
    });
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    void save();
  });

  // Enter guarda desde cualquier campo menos la descripción; en el cuadro de color agrega el color.
  form.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.isComposing) return;
    const target = e.target as HTMLElement;
    if (target.tagName === "TEXTAREA" || target.tagName === "BUTTON") return;
    e.preventDefault();
    if (target.id === "qc-color-input" && addColor()) return;
    if (target.id === "qc-size-input" && addSizeFromInput()) return;
    if (
      (target.id === "qc-size-from" || target.id === "qc-size-to") &&
      (text("qc-size-from").value !== "" || text("qc-size-to").value !== "")
    ) {
      addSizeRange();
      return;
    }
    void save();
  });

  el<HTMLButtonElement>("qc-color-add").addEventListener("click", () => {
    addColor();
    text("qc-color-input").focus();
  });

  el<HTMLButtonElement>("qc-size-add").addEventListener("click", () => {
    addSizeFromInput();
    text("qc-size-input").focus();
  });
  el<HTMLButtonElement>("qc-size-range").addEventListener(
    "click",
    addSizeRange,
  );

  el<HTMLButtonElement>("qc-sku-edit").addEventListener("click", () => {
    el<HTMLElement>("qc-sku-manual").classList.remove("hidden");
    text("qc-sku").focus();
  });

  el<HTMLButtonElement>("qc-dup").addEventListener("click", () => {
    readTextFields();
    if (editing) {
      // Una copia nueva del producto que se está editando: sin guardar y sin fotos.
      editing = null;
      values = duplicateOf(values);
      manualSku = "";
      paintAll();
      say("Copia nueva: cambia lo que haga falta y agrega sus fotos.", null);
      text("qc-name").focus();
      return;
    }
    const empty = values.name.trim() === "" && values.imageUrls.length === 0;
    if (empty && lastSaved) {
      values = duplicateOf(lastSaved);
      manualSku = "";
      paintAll();
      say(
        "Copia del último producto: cambia lo que haga falta y agrega sus fotos.",
        null,
      );
      text("qc-name").focus();
      changed();
      return;
    }
    void save("copy");
  });

  const fileInput = el<HTMLInputElement>("qc-files");
  el<HTMLButtonElement>("qc-add-photos").addEventListener("click", () =>
    fileInput.click(),
  );
  fileInput.addEventListener("change", () => {
    const files = Array.from(fileInput.files ?? []);
    fileInput.value = "";
    void addFiles(files);
  });
  const drop = el<HTMLElement>("qc-drop");
  drop.addEventListener("dragover", (e) => e.preventDefault());
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    void addFiles(Array.from(e.dataTransfer?.files ?? []));
  });

  function stopEditing(): void {
    if (!editing) return;
    values = editing.stash;
    manualSku = editing.stashSku;
    editing = null;
    paintAll();
  }

  window.addEventListener("qc:edit", (e) => {
    const product = (e as CustomEvent<AdminProduct>).detail;
    readTextFields();
    editing = {
      sku: product.sku,
      updatedAt: product.updatedAt,
      initial: productToForm(product),
      stash: editing ? editing.stash : values,
      stashSku: editing ? editing.stashSku : manualSku,
    };
    values = productToForm(product);
    manualSku = "";
    paintAll();
    say("", null);
    panel.scrollIntoView({ block: "start" });
    text("qc-name").focus();
  });
  el<HTMLButtonElement>("qc-cancel-edit").addEventListener("click", () => {
    stopEditing();
    say("", null);
  });
  window.addEventListener("qc:products", (e) => {
    const list = (e as CustomEvent<AdminProduct[]>).detail;
    knownCategories = [
      ...new Set(list.map((p) => p.category).filter((c): c is string => !!c)),
    ];
    paintCategoryList();
  });

  // ---- Arranque -----------------------------------------------------------------------------

  try {
    const catalog = await fetchTenantCatalog(tenantId);
    knownCategories = [
      ...new Set(
        catalog.products
          .map((p) => p.category)
          .filter((c): c is string => c !== null && c !== ""),
      ),
    ];
  } catch {
    knownCategories = [];
  }
  paintCategoryList();

  let draft: FormValues | null;
  try {
    draft = loadDraft(localStorage, tenantId);
  } catch {
    draft = null;
  }
  if (draft) {
    values = draft;
    say("Recuperé tu borrador. Sigue donde quedaste.", null);
  }
  paintAll();
  panel.classList.remove("hidden");
}
