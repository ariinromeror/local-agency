import { apiErrorText, OwnerApiError } from "./api";
import {
  createProduct,
  deleteProduct,
  fetchCatalog,
  updateProduct,
  uploadPhoto,
  type CatalogProduct,
} from "./catalog-data";
import {
  categorySuggestions,
  isLowStock,
  photoErrorText,
  photoQuotaText,
  photosSkippedText,
  productErrorText,
  CATALOG_PAGE,
  pageSlice,
  searchProducts,
  stockText,
} from "./catalog-view";
import { moneyText } from "./orders-view";
import {
  applyFailure,
  byId,
  classifyError,
  el,
  initBands,
  type Flags,
} from "./panel-common";
import { PhotoError } from "@local-saas-engine/core/photo";
import {
  addPhotos,
  clearColorFromPhotos,
  makeCover,
  removePhoto,
  removePhotoColor,
  setPhotoColor,
} from "./photo-list";
import { initPublishState } from "./publish-state-app";
import {
  activeVariants,
  buildProductBody,
  gridTotals,
  validateForm,
  variantGrid,
  type FormValues,
} from "@local-saas-engine/core/product-form";
import { loadMe, type Me } from "./shell";
import { sortSizes } from "@local-saas-engine/core/sizes";
import {
  addRangeSizes,
  addTypedSize,
  dropSize,
  toggleSize,
} from "./size-editor";
import {
  COLOR_LIMITS,
  PRODUCT_LIMITS,
  colorsAreValid,
  optionValues,
  variantKey,
  type ProductField,
} from "@local-saas-engine/core/product-input";

const FIELD_IDS: Record<ProductField, string> = {
  name: "f-name",
  price: "f-price",
  sale_price: "f-sale-price",
  low_stock: "f-low-stock",
  category: "f-category",
  photo: "f-photo-btn",
  photo_count: "f-photo-btn",
  stock: "f-stock",
  option_stock: "f-grid-box",
  color: "f-color-new",
  size: "f-grid-box",
};

/** Pantalla /catalogo: lista, buscador y editor de producto (publicar se hace en la sección Publicar). */
export async function initCatalog(): Promise<void> {
  const status = byId("cat-status");
  const list = byId("cat-list");
  const search = byId<HTMLInputElement>("cat-search");
  const more = byId<HTMLButtonElement>("cat-more");
  let shownCount = CATALOG_PAGE;
  const editor = byId<HTMLDialogElement>("cat-editor");
  const form = byId<HTMLFormElement>("cat-form");
  const formError = byId("cat-form-error");
  const saveBtn = byId<HTMLButtonElement>("f-save");
  const deleteBtn = byId<HTMLButtonElement>("f-delete");
  const confirmBox = byId("f-confirm");
  const publishState = initPublishState(byId("cat-publish-state"), "catalog");
  const input = (id: string) => byId<HTMLInputElement>(id);

  const flags: Flags = {
    offline: navigator.onLine === false,
    readOnly: false,
    blocked: false,
  };
  const bands = initBands(() => void load());
  let me: Me | null = null;
  let products: CatalogProduct[] = [];
  let editing: CatalogProduct | null = null;
  let photoUrls: string[] = [];
  let initialStock = { none: true, text: "" };
  /** Colores del producto que se edita, en orden. */
  let colors: string[] = [];
  /** Tallas del producto que se edita (fijas, viejas y propias), en el orden de guardado. */
  let sizes: string[] = [];
  /** Foto → color (la pantalla de fotos por color la edita en la Task 16; aquí solo se conserva). */
  let imageColors: Record<string, string> = {};
  /** Lo escrito en cada cuadro de la tablita, por clave `color|talla` (talla o color si falta el otro). */
  let cells: Record<string, string> = {};
  let initialVariants: {
    on: boolean;
    keys: string[];
    texts: Record<string, string>;
  } = { on: false, keys: [], texts: {} };
  let saving = false;

  /** Solo lectura o sesión bloqueada: no se crea, edita, borra ni guarda nada. */
  function locked(): boolean {
    return flags.readOnly || flags.blocked;
  }

  function syncBands(): void {
    bands.setOffline(flags.offline);
    bands.setReadOnly(flags.readOnly);
    const lock = locked();
    byId<HTMLButtonElement>("cat-new").disabled = lock;
    // El editor se puede abrir para consultar; todos sus campos quedan apagados.
    byId<HTMLFieldSetElement>("cat-fields").disabled = lock;
    const note = byId("cat-readonly-note");
    note.textContent = apiErrorText("tenant_read_only");
    note.hidden = !flags.readOnly;
    byId<HTMLButtonElement>("f-photo-btn").disabled =
      lock || photoUrls.length >= PRODUCT_LIMITS.photosMax;
    saveBtn.disabled = lock || saving;
    deleteBtn.disabled = lock;
    byId<HTMLButtonElement>("f-confirm-yes").disabled = lock;
  }

  function card(p: CatalogProduct): HTMLLIElement {
    const li = el("li");
    const open = el(
      "button",
      "flex min-h-11 w-full items-center gap-4 p-3 text-left hover:bg-[var(--color-paper)]",
    );
    open.type = "button";
    const img = el(
      "img",
      "size-20 shrink-0 rounded-lg bg-[var(--color-paper)] object-cover",
    );
    img.alt = "";
    img.src = p.imageUrl;
    const info = el("div", "flex min-w-0 flex-1 flex-col gap-1");
    const off = !p.active || p.stock === 0;
    info.append(
      el("p", "break-words font-semibold", p.name),
      el(
        "p",
        off ? "tag tag-danger" : "tag tag-ok",
        !p.active ? "Oculto" : off ? "Agotado" : "Disponible",
      ),
      priceLine(p),
      stockLine(p),
    );
    open.append(img, info);
    open.addEventListener("click", () => openEditor(p));
    li.append(open);
    return li;
  }

  /** «Quedan 2» y, si ya es poco, la etiqueta roja «Quedan pocas». */
  function stockLine(p: CatalogProduct): HTMLElement {
    const line = el("p", "t-secondary", stockText(p));
    if (isLowStock(p)) {
      line.append(" ", el("span", "tag tag-danger", "Quedan pocas"));
    }
    return line;
  }

  /** «Pan · 20,00 $»; con oferta, el precio normal tachado y la oferta al lado. */
  function priceLine(p: CatalogProduct): HTMLElement {
    const currency = me?.tenant.currency ?? p.currency;
    const line = el("p", "t-secondary", `${p.category ?? "Sin categoría"} · `);
    if (p.salePriceMinor === null) {
      line.append(moneyText(p.priceMinor, currency));
    } else {
      line.append(
        el("s", "", moneyText(p.priceMinor, currency)),
        ` ${moneyText(p.salePriceMinor, currency)}`,
      );
    }
    return line;
  }

  function fillCategories(): void {
    byId("f-category-list").replaceChildren(
      ...categorySuggestions(products).map((c) => {
        const option = el("option");
        option.value = c;
        return option;
      }),
    );
  }

  function render(focusFrom = -1): void {
    fillCategories();
    const shown = searchProducts(products, search.value);
    const page = pageSlice(shown, shownCount);
    list.replaceChildren(...page.items.map(card));
    more.hidden = page.rest === 0;
    more.textContent = `Ver más (quedan ${page.rest})`;
    if (focusFrom >= 0) {
      list.children[focusFrom]
        ?.querySelector<HTMLElement>("button, a")
        ?.focus();
    }
    if (products.length === 0) {
      status.textContent = "Aún no tienes productos. Agrega el primero.";
      status.hidden = false;
      list.hidden = true;
    } else if (shown.length === 0) {
      status.textContent = "Ningún producto coincide con tu búsqueda.";
      status.hidden = false;
      list.hidden = true;
    } else {
      status.hidden = true;
      list.hidden = false;
    }
  }

  async function load(): Promise<void> {
    try {
      me = await loadMe();
      // El permiso llega en GET /me: el aviso y los botones se ajustan antes de pintar nada.
      flags.readOnly = me.readOnly;
      const data = await fetchCatalog();
      products = data.products;
      flags.offline = false;
      bands.setError(null);
      render();
    } catch (err) {
      const { clearData } = applyFailure(classifyError(err), flags, bands);
      if (clearData) products = [];
      if (products.length === 0) {
        status.textContent = "No pudimos cargar tu catálogo.";
        status.hidden = false;
      }
    }
    syncBands();
    void publishState.refresh();
  }

  function showFormError(text: string, focusId?: string): void {
    formError.textContent = text;
    formError.hidden = false;
    if (focusId) byId(focusId).focus();
  }

  function photoButton(text: string, label: string, onClick: () => void) {
    const b = el(
      "button",
      "btn min-h-11 w-full px-2 text-sm leading-tight",
      text,
    );
    b.type = "button";
    b.setAttribute("aria-label", label);
    b.addEventListener("click", onClick);
    return b;
  }

  /** Pinta las miniaturas (la primera es la portada) y apaga «Agregar» con 6. */
  function renderPhotos(noteText = ""): void {
    byId("f-photos").replaceChildren(
      ...photoUrls.map((url, i) => {
        const li = el(
          "li",
          "flex min-w-0 flex-col gap-2 rounded-lg border border-[var(--color-line)] bg-white p-2",
        );
        const img = el(
          "img",
          "aspect-square w-full rounded-md bg-[var(--color-paper)] object-cover",
        );
        img.alt = `Foto ${i + 1}`;
        img.src = url;
        li.append(img);
        if (i === 0) {
          li.append(el("p", "tag tag-ok justify-center", "Portada"));
        } else {
          li.append(
            photoButton(
              "Hacer portada",
              `Hacer portada la foto ${i + 1}`,
              () => {
                photoUrls = makeCover(photoUrls, i);
                renderPhotos();
              },
            ),
          );
        }
        if (colors.length > 0) li.append(photoColorPicker(url, i));
        li.append(
          photoButton("Quitar", `Quitar la foto ${i + 1}`, () => {
            imageColors = removePhotoColor(imageColors, url);
            photoUrls = removePhoto(photoUrls, i);
            renderPhotos();
          }),
        );
        return li;
      }),
    );
    byId<HTMLButtonElement>("f-photo-btn").disabled =
      locked() || photoUrls.length >= PRODUCT_LIMITS.photosMax;
    byId("f-photo-note").textContent = noteText;
    byId("f-photo-color-hint").hidden =
      colors.length === 0 || photoUrls.length === 0;
  }

  /** «Color de esta foto»: Todos + cada color del producto. */
  function photoColorPicker(url: string, i: number): HTMLElement {
    const wrap = el("div", "flex flex-col gap-1");
    const label = el("label", "label", "Color de esta foto");
    label.htmlFor = `f-photo-color-${i}`;
    const select = document.createElement("select");
    select.id = `f-photo-color-${i}`;
    select.className = "field";
    select.disabled = locked();
    select.append(new Option("Todos", ""));
    for (const color of colors) select.append(new Option(color, color));
    select.value = colors.includes(imageColors[url] ?? "")
      ? imageColors[url]!
      : "";
    select.addEventListener("change", () => {
      imageColors = setPhotoColor(imageColors, url, select.value);
    });
    wrap.append(label, select);
    return wrap;
  }

  function syncStockField(): void {
    input("f-stock").disabled = input("f-nostock").checked;
  }

  function sizeBoxes(): HTMLInputElement[] {
    return Array.from(
      byId("f-sizes").querySelectorAll<HTMLInputElement>('input[name="size"]'),
    );
  }

  function sizeMsg(text: string): void {
    byId("f-size-msg").textContent = text;
  }

  /** Casillas, etiquetas y tablita al día con la lista de tallas. */
  function paintSizes(): void {
    for (const box of sizeBoxes()) box.checked = sizes.includes(box.value);
    byId("f-size-chips").replaceChildren(
      ...sizes.map((size) => {
        const li = el(
          "li",
          "inline-flex min-h-11 items-center gap-1 rounded-lg border border-[var(--color-line)] pl-3 font-semibold",
        );
        const label = el("span", "break-words");
        label.textContent = size;
        const remove = el(
          "button",
          "inline-flex size-11 items-center justify-center",
        );
        remove.type = "button";
        remove.textContent = "×";
        remove.setAttribute("aria-label", `Quitar la talla ${size}`);
        remove.addEventListener("click", () => removeSize(size));
        li.append(label, remove);
        return li;
      }),
    );
    byId("f-size-note").hidden = sizes.length === 0;
    renderGrid();
  }

  function setSizes(next: string[]): void {
    sizes = next;
    sizeMsg("");
    paintSizes();
  }

  /** Quita la talla con sus cantidades; el foco vuelve al cuadro «Otra talla». */
  function removeSize(size: string): void {
    const next = dropSize({ sizes, cells }, size);
    cells = next.cells;
    setSizes(next.sizes);
    input("f-size-input").focus();
  }

  function addTypedFromInput(): boolean {
    const field = input("f-size-input");
    const out = addTypedSize(sizes, field.value);
    if (out.message !== "") {
      sizeMsg(out.message);
      return false;
    }
    field.value = "";
    setSizes(out.sizes);
    return true;
  }

  function addRangeFromInputs(): void {
    const out = addRangeSizes(
      sizes,
      input("f-size-from").value,
      input("f-size-to").value,
    );
    if (out.message !== "") return sizeMsg(out.message);
    input("f-size-from").value = "";
    input("f-size-to").value = "";
    setSizes(out.sizes);
  }

  /** Lo que el dueño dejó escrito en «Otra talla» sin pulsar «+», se agrega al guardar. */
  function addSizePending(): boolean {
    if (input("f-size-input").value.trim() === "") return true;
    return addTypedFromInput();
  }

  function renderTotals(): void {
    byId("f-option-total").textContent =
      `Total: ${gridTotals(readForm()).total}`;
  }

  /**
   * La tablita de cantidades: filas = colores, columnas = tallas marcadas. Sin colores hay una sola
   * fila sin nombre; sin tallas, una sola columna «¿Cuántas tienes?». Sin colores ni tallas no hay
   * tablita: vale la cantidad única de abajo.
   */
  function renderGrid(): void {
    const values = readForm();
    const on = activeVariants(values) !== null;
    byId("f-stock-box").hidden = on;
    byId("f-grid-box").hidden = !on;
    const grid = byId("f-grid");
    if (!on) {
      grid.replaceChildren();
      return;
    }
    const { rows, cols } = variantGrid(values);
    const head = el("tr");
    const corner = el("th", "p-1 text-left font-medium");
    corner.scope = "col";
    corner.textContent = rows[0] === null ? "" : "Color";
    head.append(corner);
    for (const col of cols) {
      const th = el("th", "p-1 text-center font-semibold");
      th.scope = "col";
      th.textContent = col ?? "¿Cuántas tienes?";
      head.append(th);
    }
    const body = rows.map((row) => {
      const tr = el("tr");
      const name = el("th", "p-1 pr-3 text-left font-semibold break-words");
      name.scope = "row";
      name.textContent = row ?? "";
      tr.append(name);
      for (const col of cols) {
        const key = variantKey(row, col);
        const td = el("td", "p-1");
        const qty = el("input", "field num w-20 text-right");
        qty.inputMode = "numeric";
        qty.dataset.key = key;
        qty.value = cells[key] ?? "";
        qty.setAttribute(
          "aria-label",
          `Cantidad de ${[row, col].filter(Boolean).join(" ")}`,
        );
        td.append(qty);
        tr.append(td);
      }
      return tr;
    });
    const thead = el("thead");
    thead.append(head);
    const tbody = el("tbody");
    tbody.append(...body);
    grid.replaceChildren(thead, tbody);
    renderTotals();
  }

  /** Las etiquetas de los colores, cada una con su botón para quitarla. */
  function renderColors(): void {
    byId("f-color-chips").replaceChildren(
      ...colors.map((color, i) => {
        const li = el(
          "li",
          "inline-flex min-h-11 items-center gap-1 rounded-lg border border-[var(--color-line)] pl-3 font-semibold",
        );
        const label = el("span", "break-words");
        label.textContent = color;
        const remove = el(
          "button",
          "inline-flex size-11 items-center justify-center",
        );
        remove.type = "button";
        remove.textContent = "×";
        remove.setAttribute("aria-label", `Quitar el color ${color}`);
        remove.addEventListener("click", () => removeColor(i));
        li.append(label, remove);
        return li;
      }),
    );
  }

  function colorHint(text: string): void {
    byId("f-color-hint").textContent = text;
  }

  const COLOR_HINT = `Hasta ${COLOR_LIMITS.max} colores. Si no usa colores, déjalo vacío.`;

  function addColor(): void {
    const field = input("f-color-new");
    const name = field.value.replace(/\s+/g, " ").trim();
    if (name === "") return;
    if (colors.length >= COLOR_LIMITS.max) {
      return colorHint(`Un producto lleva hasta ${COLOR_LIMITS.max} colores.`);
    }
    if (!colorsAreValid([...colors, name])) {
      return colorHint(
        name.length > COLOR_LIMITS.nameMax || name.includes("|")
          ? `Cada color: hasta ${COLOR_LIMITS.nameMax} letras y sin «|».`
          : "Ese color ya está en la lista.",
      );
    }
    colors = [...colors, name];
    field.value = "";
    colorHint(COLOR_HINT);
    renderColors();
    renderGrid();
    renderPhotos();
    field.focus();
  }

  /** Quita el color con sus cantidades y las fotos que le tocaban. */
  function removeColor(index: number): void {
    const gone = colors[index];
    if (gone === undefined) return;
    colors = colors.filter((_, i) => i !== index);
    cells = Object.fromEntries(
      Object.entries(cells).filter(
        ([key]) => key !== gone && !key.startsWith(`${gone}|`),
      ),
    );
    imageColors = clearColorFromPhotos(imageColors, gone);
    colorHint(COLOR_HINT);
    renderColors();
    renderGrid();
    renderPhotos();
  }

  function openEditor(p: CatalogProduct | null): void {
    editing = p;
    byId("cat-editor-title").textContent = p
      ? "Editar producto"
      : "Nuevo producto";
    formError.hidden = true;
    confirmBox.hidden = true;
    deleteBtn.hidden = p === null;
    input("f-name").value = p?.name ?? "";
    input("f-price").value = p ? (p.priceMinor / 100).toFixed(2) : "";
    input("f-sale-price").value =
      p?.salePriceMinor != null ? (p.salePriceMinor / 100).toFixed(2) : "";
    input("f-low-stock").value =
      p?.lowStockAlert != null ? String(p.lowStockAlert) : "";
    input("f-category").value = p?.category ?? "";
    byId<HTMLTextAreaElement>("f-description").value = p?.description ?? "";
    input("f-nostock").checked = p ? p.stock === null : true;
    input("f-stock").value = p?.stock === null || !p ? "" : String(p.stock);
    input("f-active").checked = p?.active ?? true;
    const { Colores: savedColors = [], ...sizeOptions } = p?.options ?? {};
    sizes = sortSizes(optionValues(sizeOptions));
    sizeMsg("");
    input("f-size-input").value = "";
    input("f-size-from").value = "";
    input("f-size-to").value = "";
    colors = [...savedColors];
    imageColors = { ...(p?.imageColors ?? {}) };
    cells = Object.fromEntries(
      Object.entries(p?.optionStock ?? {}).map(([key, n]) => [key, String(n)]),
    );
    input("f-color-new").value = "";
    colorHint(COLOR_HINT);
    renderColors();
    {
      const keys = activeVariants(readForm());
      initialVariants = {
        on: Boolean(p?.optionStock),
        keys: p?.optionStock && keys ? keys : [],
        texts: p?.optionStock ? { ...cells } : {},
      };
    }
    initialStock = {
      none: input("f-nostock").checked,
      text: input("f-stock").value,
    };
    photoUrls = p ? [...p.imageUrls] : [];
    renderPhotos();
    syncStockField();
    renderGrid();
    syncBands();
    editor.showModal();
    input("f-name").focus();
  }

  function readForm(): FormValues {
    return {
      name: input("f-name").value,
      price: input("f-price").value,
      salePrice: input("f-sale-price").value,
      lowStockAlert: input("f-low-stock").value,
      category: input("f-category").value,
      description: byId<HTMLTextAreaElement>("f-description").value,
      sizes,
      colors,
      imageUrls: photoUrls,
      imageColors,
      stock: input("f-stock").value,
      noStockControl: input("f-nostock").checked,
      optionStock: cells,
      active: input("f-active").checked,
    };
  }

  function actionError(err: unknown): string {
    const failure = classifyError(err);
    if (failure.kind === "offline") return apiErrorText("offline");
    if (failure.kind === "readonly") return apiErrorText("tenant_read_only");
    if (failure.kind === "unauthorized") return "";
    return failure.text;
  }

  function invalidProductText(err: unknown): string | null {
    if (err instanceof OwnerApiError && err.code === "invalid_product") {
      // La API no manda el campo en el código; el formulario ya lo validó, así que es un caso raro.
      return "Revisa los datos del producto.";
    }
    return null;
  }

  byId("cat-new").addEventListener("click", () => openEditor(null));
  byId("f-cancel").addEventListener("click", () => editor.close());
  byId("cat-close").addEventListener("click", () => editor.close());
  input("f-nostock").addEventListener("change", syncStockField);
  byId("f-sizes").addEventListener("change", (event) => {
    const box = event.target;
    if (!(box instanceof HTMLInputElement) || box.name !== "size") return;
    const out = toggleSize({ sizes, cells }, box.value, box.checked);
    cells = out.state.cells;
    setSizes(out.state.sizes);
    if (out.message !== "") sizeMsg(out.message);
  });
  byId("f-size-add").addEventListener("click", () => {
    addTypedFromInput();
    input("f-size-input").focus();
  });
  byId("f-size-range").addEventListener("click", addRangeFromInputs);
  input("f-size-input").addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    // Enter agrega la talla; no envía el formulario.
    event.preventDefault();
    addTypedFromInput();
  });
  for (const id of ["f-size-from", "f-size-to"]) {
    input(id).addEventListener("keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      addRangeFromInputs();
    });
  }
  byId("f-grid").addEventListener("input", (event) => {
    const field = event.target;
    if (field instanceof HTMLInputElement && field.dataset.key !== undefined) {
      cells[field.dataset.key] = field.value;
      renderTotals();
    }
  });
  byId("f-color-add").addEventListener("click", addColor);
  input("f-color-new").addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    // Enter agrega el color; no envía el formulario.
    event.preventDefault();
    addColor();
  });
  search.addEventListener("input", () => {
    shownCount = CATALOG_PAGE;
    render();
  });
  more.addEventListener("click", () => {
    const first = shownCount;
    shownCount += CATALOG_PAGE;
    render(first);
  });
  byId("f-photo-btn").addEventListener("click", () => input("f-photo").click());

  input("f-photo").addEventListener("change", async () => {
    const files = Array.from(input("f-photo").files ?? []);
    input("f-photo").value = "";
    if (files.length === 0) return;
    formError.hidden = true;
    const room = Math.max(0, PRODUCT_LIMITS.photosMax - photoUrls.length);
    const taken = files.slice(0, room);
    const skipped = files.length - taken.length;
    saveBtn.disabled = true;
    let problem = "";
    try {
      // De una en una: un error en una foto no tira las que ya subieron.
      for (const [i, file] of taken.entries()) {
        byId("f-photo-note").textContent =
          `Subiendo foto ${i + 1} de ${taken.length}…`;
        try {
          photoUrls = addPhotos(photoUrls, [await uploadPhoto(file)]).list;
          renderPhotos(`Subiendo foto ${i + 1} de ${taken.length}…`);
        } catch (err) {
          if (err instanceof PhotoError) {
            problem = photoErrorText(err.reason);
          } else if (
            err instanceof OwnerApiError &&
            err.code === "photo_quota_reached"
          ) {
            problem = photoQuotaText();
            break;
          } else {
            problem =
              err instanceof OwnerApiError
                ? actionError(err)
                : "No pudimos subir la foto. Revisa tu internet e inténtalo otra vez.";
          }
        }
      }
    } finally {
      saveBtn.disabled = locked() || saving;
    }
    renderPhotos(skipped > 0 ? photosSkippedText(skipped) : "");
    if (problem !== "") showFormError(problem);
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (saving) return;
    // Una talla escrita sin pulsar «+» se agrega al guardar; si no vale, se queda el aviso.
    if (!addSizePending()) return input("f-size-input").focus();
    const values = readForm();
    const bad = validateForm(values);
    if (bad) return showFormError(productErrorText(bad), FIELD_IDS[bad]);
    const stockChanged =
      editing === null ||
      values.noStockControl !== initialStock.none ||
      (!values.noStockControl && values.stock.trim() !== initialStock.text);
    const variants = activeVariants(values);
    const optionStockChanged =
      (variants !== null) !== initialVariants.on ||
      (variants !== null &&
        (variants.join("\u0000") !== initialVariants.keys.join("\u0000") ||
          variants.some(
            (key) =>
              (values.optionStock[key] ?? "").trim() !==
              (initialVariants.texts[key] ?? "").trim(),
          )));
    const body = buildProductBody(
      values,
      { stockChanged, optionStockChanged },
      editing?.updatedAt ?? null,
      products.flatMap((p) => (p.category ? [p.category] : [])),
    );
    saving = true;
    saveBtn.disabled = true;
    formError.hidden = true;
    try {
      if (editing) await updateProduct(editing.sku, body);
      else await createProduct(body);
      editor.close();
      await load();
    } catch (err) {
      // Si el permiso cambió mientras editaba, el editor se bloquea en el acto.
      if (classifyError(err).kind === "readonly") {
        flags.readOnly = true;
        syncBands();
      }
      showFormError(invalidProductText(err) ?? actionError(err));
    } finally {
      saving = false;
      saveBtn.disabled = locked();
    }
  });

  deleteBtn.addEventListener("click", () => {
    confirmBox.hidden = false;
  });
  byId("f-confirm-no").addEventListener("click", () => {
    confirmBox.hidden = true;
  });
  byId("f-confirm-yes").addEventListener("click", async () => {
    if (!editing) return;
    try {
      await deleteProduct(editing.sku);
      editor.close();
      await load();
    } catch (err) {
      confirmBox.hidden = true;
      showFormError(actionError(err));
    }
  });

  await load();
}
