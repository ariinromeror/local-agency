import {
  INVENTORY_COLUMNS,
  chunk,
  parsePasted,
  pastedToRows,
  reviewRows,
  type SheetRow,
} from "@local-saas-engine/core/inventory-sheet";
import { PhotoError } from "@local-saas-engine/core/photo";
import {
  PRODUCT_LIMITS,
  type ProductInput,
} from "@local-saas-engine/core/product-input";
import {
  fetchTenantCatalog,
  fetchTenants,
  importCatalog,
  uploadCatalogPhoto,
  type AdminProduct,
  type ImportResult,
  type RowError,
} from "./api";
import {
  importErrorText,
  problemText,
  rowErrorText,
  rowToSheetRow,
  summaryText,
} from "./inventory-view";
import { el } from "./ui";

/** Una fila de la tabla: lo que se ve más lo que la pantalla recuerda de ella. */
type Line = {
  sheet: SheetRow;
  /** El producto ya existe en el negocio: su SKU no se edita ni se puede quitar la fila. */
  existing: boolean;
  /** Avisos de la última revisión. */
  notes: string[];
  /** Aviso de la última subida de fotos (por ejemplo, una HEIC que no se pudo leer). */
  photoNote: string;
  busy: string;
  noteCell: HTMLElement | null;
};

const FIELD_LABEL: Record<(typeof INVENTORY_COLUMNS)[number], string> = {
  sku: "SKU",
  name: "Nombre",
  price: "Precio",
  category: "Categoría",
  options: "Opciones",
  quantity: "Cantidad",
  description: "Descripción",
};

function newLine(sheet: SheetRow, existing: boolean): Line {
  return {
    sheet,
    existing,
    notes: [],
    photoNote: "",
    busy: "",
    noteCell: null,
  };
}

function emptySheet(): SheetRow {
  return {
    sku: "",
    name: "",
    price: "",
    category: "",
    options: "",
    quantity: "",
    description: "",
    imageUrls: [],
  };
}

function isBlank(row: SheetRow): boolean {
  return (
    INVENTORY_COLUMNS.every((f) => row[f].trim() === "") &&
    row.imageUrls.length === 0
  );
}

export async function initInventoryPage(): Promise<void> {
  const errorBox = el<HTMLElement>("inv-error");
  const panel = el<HTMLElement>("inv-panel");
  const id = new URLSearchParams(window.location.search).get("id");
  if (!id || id.length < 10) {
    errorBox.textContent =
      "Falta el negocio. Vuelve a la lista y ábrelo desde ahí.";
    errorBox.classList.remove("hidden");
    return;
  }
  el<HTMLAnchorElement>("inv-back").href =
    `/negocio/?id=${encodeURIComponent(id)}`;
  el<HTMLAnchorElement>("inv-bulk").href =
    `/carga/?id=${encodeURIComponent(id)}`;
  el<HTMLAnchorElement>("inv-cards").href =
    `/inventario/?id=${encodeURIComponent(id)}`;

  const body = el<HTMLElement>("inv-rows");
  const msg = el<HTMLElement>("inv-msg");
  const pasteMsg = el<HTMLElement>("inv-paste-msg");
  const reviewBtn = el<HTMLButtonElement>("btn-inv-review");
  const saveBtn = el<HTMLButtonElement>("btn-inv-save");

  let products: AdminProduct[] = [];
  let lines: Line[] = [];
  /** Lo que «Revisar» dejó listo para «Guardar» (null = hay que revisar otra vez). */
  let ready: { inputs: ProductInput[]; lineOf: number[] } | null = null;

  function say(text: string, ok: boolean | null): void {
    msg.textContent = text;
    msg.className =
      "text-sm font-semibold " +
      (ok === null
        ? "text-[var(--color-ink-soft)]"
        : ok
          ? "text-[var(--color-ok)]"
          : "text-[var(--color-danger)]");
  }

  function dirty(): void {
    ready = null;
    saveBtn.disabled = true;
  }

  function paintNotes(line: Line): void {
    if (!line.noteCell) return;
    const all = [line.busy, line.photoNote, ...line.notes].filter(Boolean);
    line.noteCell.replaceChildren(
      ...all.map((text) => {
        const p = document.createElement("p");
        p.textContent = text;
        return p;
      }),
    );
  }

  const INPUT_CLASS =
    "min-h-11 w-full min-w-0 rounded-md border border-[var(--color-line)] px-2";
  const BUTTON_CLASS =
    "min-h-11 rounded-md border border-[var(--color-line)] px-3 text-sm font-semibold hover:border-[var(--color-accent)]";

  function photosCell(line: Line): HTMLElement {
    const cell = document.createElement("div");
    cell.className = "flex min-w-44 flex-wrap items-center gap-2";
    line.sheet.imageUrls.forEach((url, i) => {
      const wrap = document.createElement("span");
      wrap.className = "relative inline-block";
      const img = document.createElement("img");
      img.src = url;
      img.alt = i === 0 ? "Foto de portada" : `Foto ${i + 1}`;
      img.className = "h-11 w-11 rounded object-cover";
      img.loading = "lazy";
      const del = document.createElement("button");
      del.type = "button";
      del.textContent = "×";
      del.setAttribute("aria-label", `Quitar la foto ${i + 1}`);
      del.className =
        "absolute -right-1 -top-1 h-6 w-6 rounded-full bg-white text-sm font-semibold shadow";
      del.addEventListener("click", () => {
        line.sheet.imageUrls.splice(i, 1);
        dirty();
        render();
      });
      wrap.append(img, del);
      cell.append(wrap);
    });
    const file = document.createElement("input");
    file.type = "file";
    file.accept = "image/*";
    file.multiple = true;
    file.className = "hidden";
    file.addEventListener("change", () => {
      const files = Array.from(file.files ?? []);
      file.value = "";
      void addPhotos(line, files);
    });
    const add = document.createElement("button");
    add.type = "button";
    add.className = BUTTON_CLASS;
    add.textContent = `Agregar fotos (${line.sheet.imageUrls.length}/${PRODUCT_LIMITS.photosMax})`;
    add.disabled = line.sheet.imageUrls.length >= PRODUCT_LIMITS.photosMax;
    add.addEventListener("click", () => file.click());
    cell.append(file, add);
    return cell;
  }

  function render(): void {
    body.replaceChildren(
      ...lines.map((line, index) => {
        const tr = document.createElement("tr");
        tr.className = "border-t border-[var(--color-line)] align-top";

        const num = document.createElement("td");
        num.className = "px-2 py-2 text-[var(--color-ink-soft)]";
        num.textContent = String(index + 1);
        tr.append(num);

        for (const field of INVENTORY_COLUMNS) {
          const td = document.createElement("td");
          td.className = "px-2 py-2";
          const input = document.createElement("input");
          input.className = INPUT_CLASS;
          input.value = line.sheet[field];
          input.setAttribute(
            "aria-label",
            `${FIELD_LABEL[field]}, fila ${index + 1}`,
          );
          if (field === "sku") {
            input.readOnly = line.existing;
            input.placeholder = line.existing ? "" : "automático";
          }
          if (field === "price") input.inputMode = "decimal";
          input.addEventListener("input", () => {
            line.sheet[field] = input.value;
            dirty();
          });
          td.append(input);
          tr.append(td);
        }

        const photos = document.createElement("td");
        photos.className = "px-2 py-2";
        photos.append(photosCell(line));
        tr.append(photos);

        const notes = document.createElement("td");
        notes.className =
          "px-2 py-2 text-sm font-semibold text-[var(--color-danger)]";
        line.noteCell = notes;
        paintNotes(line);
        tr.append(notes);

        const actions = document.createElement("td");
        actions.className = "px-2 py-2";
        if (!line.existing) {
          const del = document.createElement("button");
          del.type = "button";
          del.className = BUTTON_CLASS;
          del.textContent = "Quitar fila";
          del.addEventListener("click", () => {
            lines.splice(index, 1);
            dirty();
            render();
          });
          actions.append(del);
        }
        tr.append(actions);
        return tr;
      }),
    );
  }

  async function addPhotos(line: Line, files: File[]): Promise<void> {
    const room = Math.max(
      0,
      PRODUCT_LIMITS.photosMax - line.sheet.imageUrls.length,
    );
    const taken = files.slice(0, room);
    const problems: string[] = [];
    if (files.length > room) {
      problems.push(
        `Solo caben ${PRODUCT_LIMITS.photosMax} fotos por producto: ${files.length - room} no se agregaron.`,
      );
    }
    line.photoNote = "";
    for (const [i, file] of taken.entries()) {
      line.busy = `Subiendo foto ${i + 1} de ${taken.length}…`;
      paintNotes(line);
      try {
        line.sheet.imageUrls.push(await uploadCatalogPhoto(id as string, file));
        dirty();
      } catch (e) {
        if (e instanceof PhotoError) {
          problems.push(
            e.reason === "unreadable"
              ? problemText({ field: "photo_format", code: "unreadable" })
              : importErrorText("photo_too_large"),
          );
        } else {
          problems.push(importErrorText(e instanceof Error ? e.message : ""));
          if (e instanceof Error && e.message === "photo_quota_reached") break;
        }
      }
    }
    line.busy = "";
    line.photoNote = problems.join(" ");
    render();
  }

  function clearNotes(): void {
    for (const l of lines) l.notes = [];
  }

  function applyRowErrors(
    result: ImportResult,
    offset: number,
    lineOf: number[],
  ): boolean {
    let any = false;
    for (const r of result.rows) {
      if (r.status !== "error") continue;
      any = true;
      const line = lines[lineOf[offset + r.row - 1] ?? -1];
      if (line) line.notes.push(rowErrorText(r.error ?? "invalid_row"));
    }
    return any;
  }

  function blameLine(e: unknown, offset: number, lineOf: number[]): void {
    const row = (e as RowError).row;
    const line =
      row === undefined ? undefined : lines[lineOf[offset + row - 1] ?? -1];
    if (line)
      line.notes.push(
        importErrorText(e instanceof Error ? e.message : "", row),
      );
  }

  async function review(): Promise<void> {
    dirty();
    clearNotes();
    reviewBtn.disabled = true;
    say("Revisando…", null);
    try {
      const lineOf: number[] = [];
      const sheets: SheetRow[] = [];
      lines.forEach((l, i) => {
        if (isBlank(l.sheet)) return;
        lineOf.push(i);
        sheets.push(l.sheet);
      });
      if (sheets.length === 0) {
        say("No hay filas para guardar.", false);
        return;
      }
      const reviews = reviewRows(
        sheets,
        products.map((p) => ({
          sku: p.sku,
          category: p.category,
          imageUrls: p.imageUrls,
        })),
      );
      const inputs: ProductInput[] = [];
      let bad = 0;
      reviews.forEach((r, k) => {
        const line = lines[lineOf[k] as number];
        if (!line) return;
        if (r.ok) {
          inputs.push(r.input);
        } else {
          bad += 1;
          line.notes = r.problems.map(problemText);
        }
      });
      if (bad > 0) {
        say(
          `Hay ${bad} ${bad === 1 ? "fila" : "filas"} con avisos. Corrígelas y vuelve a revisar.`,
          false,
        );
        return;
      }

      const total: ImportResult["counts"] = {
        created: 0,
        updated: 0,
        unchanged: 0,
      };
      let offset = 0;
      for (const batch of chunk(inputs)) {
        let result: ImportResult;
        try {
          result = await importCatalog(id as string, batch, true);
        } catch (e) {
          blameLine(e, offset, lineOf);
          throw e;
        }
        if (applyRowErrors(result, offset, lineOf)) {
          say("Hay filas con avisos. Corrígelas y vuelve a revisar.", false);
          return;
        }
        total.created += result.counts.created;
        total.updated += result.counts.updated;
        total.unchanged += result.counts.unchanged;
        offset += batch.length;
      }
      ready = { inputs, lineOf };
      saveBtn.disabled = false;
      say(
        `Todo bien: ${summaryText({ status: "ok", dry_run: true, counts: total, rows: [] })}. Ya puedes guardar.`,
        true,
      );
    } catch (e) {
      say(
        importErrorText(
          e instanceof Error ? e.message : "",
          (e as RowError).row,
        ),
        false,
      );
    } finally {
      reviewBtn.disabled = false;
      render();
    }
  }

  async function save(): Promise<void> {
    const todo = ready;
    if (!todo) return;
    saveBtn.disabled = true;
    reviewBtn.disabled = true;
    say("Guardando…", null);
    const total: ImportResult["counts"] = {
      created: 0,
      updated: 0,
      unchanged: 0,
    };
    let offset = 0;
    try {
      for (const batch of chunk(todo.inputs)) {
        let result: ImportResult;
        try {
          result = await importCatalog(id as string, batch, false);
        } catch (e) {
          blameLine(e, offset, todo.lineOf);
          throw e;
        }
        if (applyRowErrors(result, offset, todo.lineOf)) {
          ready = null;
          say("Una fila cambió desde la revisión. Revisa de nuevo.", false);
          render();
          return;
        }
        total.created += result.counts.created;
        total.updated += result.counts.updated;
        total.unchanged += result.counts.unchanged;
        offset += batch.length;
      }
      ready = null;
      await load();
      say(
        `Guardado: ${summaryText({ status: "ok", dry_run: false, counts: total, rows: [] })}.`,
        true,
      );
    } catch (e) {
      say(
        importErrorText(
          e instanceof Error ? e.message : "",
          (e as RowError).row,
        ),
        false,
      );
      render();
    } finally {
      reviewBtn.disabled = false;
    }
  }

  async function load(): Promise<void> {
    products = (await fetchTenantCatalog(id as string)).products;
    lines = products.map((p) => newLine(rowToSheetRow(p), true));
    render();
  }

  el<HTMLButtonElement>("btn-inv-add").addEventListener("click", () => {
    lines.push(newLine(emptySheet(), false));
    dirty();
    render();
  });

  el<HTMLButtonElement>("btn-inv-paste").addEventListener("click", () => {
    const area = el<HTMLTextAreaElement>("inv-paste");
    const rows = pastedToRows(parsePasted(area.value));
    if (rows.length === 0) {
      pasteMsg.textContent =
        "No hay filas para agregar. Pega lo que copiaste de tu hoja.";
      return;
    }
    let created = 0;
    let changed = 0;
    for (const row of rows) {
      const at =
        row.sku === ""
          ? -1
          : lines.findIndex(
              (l) =>
                l.existing &&
                l.sheet.sku.toUpperCase() === row.sku.toUpperCase(),
            );
      const target = at >= 0 ? lines[at] : undefined;
      if (target) {
        // Un producto que ya existe: se cambian sus datos y se conservan sus fotos.
        target.sheet = {
          ...row,
          sku: target.sheet.sku,
          imageUrls: target.sheet.imageUrls,
        };
        changed += 1;
      } else {
        lines.push(newLine(row, false));
        created += 1;
      }
    }
    area.value = "";
    pasteMsg.textContent = `Pegado: ${created} ${created === 1 ? "fila nueva" : "filas nuevas"}, ${changed} ${changed === 1 ? "producto existente actualizado" : "productos existentes actualizados"}. Agrega las fotos y pulsa Revisar.`;
    dirty();
    render();
  });

  reviewBtn.addEventListener("click", () => void review());
  saveBtn.addEventListener("click", () => void save());

  try {
    const tenant = (await fetchTenants()).find((t) => t.id === id);
    if (tenant) {
      el<HTMLElement>("inv-title").textContent = `Inventario de ${tenant.name}`;
    }
    await load();
    panel.classList.remove("hidden");
  } catch (e) {
    errorBox.textContent = importErrorText(e instanceof Error ? e.message : "");
    errorBox.classList.remove("hidden");
  }
}
