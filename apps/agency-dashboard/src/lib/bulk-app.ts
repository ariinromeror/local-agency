import { readBulkList, type BulkRow } from "@local-saas-engine/core/bulk-list";
import {
  matchPhotos,
  reviewBulk,
  type BulkIssue,
  type PhotoMatch,
} from "@local-saas-engine/core/bulk-photos";
import {
  applyQuotaStop,
  applyRowResults,
  applyUpload,
  newBulkState,
  nextRowBatch,
  parseState,
  pendingUploads,
  photoKey,
  progress,
  serializeState,
  toProductInput,
  type BulkFile,
  type BulkState,
} from "@local-saas-engine/core/bulk-queue";
import { PhotoError } from "@local-saas-engine/core/photo";
import { readSheet } from "read-excel-file/browser";
import {
  fetchTenantCatalog,
  fetchTenants,
  importCatalog,
  uploadCatalogPhoto,
  type RowError,
} from "./api";
import {
  doneText,
  hashCells,
  issueGroupTitle,
  parseDelimited,
  progressText,
  quotaText,
  resumeText,
  uploadErrorText,
} from "./bulk-view";
import { el } from "./ui";

const CONCURRENCY = 4;
const GROUP_ORDER: BulkIssue["kind"][] = [
  "row_error",
  "no_photo",
  "orphan_photo",
  "duplicate_sku",
  "too_many_photos",
  "exists",
];

function storageKey(tenantId: string, hash: string): string {
  return `crm-carga:${tenantId}:${hash}`;
}

function toCells(rows: readonly (readonly unknown[])[]): string[][] {
  return rows.map((r) =>
    r.map((c) => (c === null || c === undefined ? "" : String(c).trim())),
  );
}

async function readListFile(file: File): Promise<string[][]> {
  if (/\.xlsx?$/i.test(file.name)) {
    const sheet: unknown = await readSheet(file);
    return toCells(sheet as unknown[][]);
  }
  return parseDelimited(await file.text());
}

export async function initBulkPage(): Promise<void> {
  const errorBox = el<HTMLElement>("bulk-error");
  const panel = el<HTMLElement>("bulk-panel");
  const id = new URLSearchParams(window.location.search).get("id");
  if (!id || id.length < 10) {
    errorBox.textContent =
      "Falta el negocio. Vuelve a la lista y ábrelo desde ahí.";
    errorBox.classList.remove("hidden");
    return;
  }
  const tenantId: string = id;
  el<HTMLAnchorElement>("bulk-back").href =
    `/negocio/?id=${encodeURIComponent(tenantId)}`;
  el<HTMLAnchorElement>("bulk-publish").href =
    `/negocio/?id=${encodeURIComponent(tenantId)}#publish`;

  let quotaTotal = 300;
  let photosInUse = 0;
  let existingSkus: string[] = [];
  try {
    const [tenants, catalog] = await Promise.all([
      fetchTenants(),
      fetchTenantCatalog(tenantId),
    ]);
    const tenant = tenants.find((t) => t.id === tenantId);
    if (!tenant) throw new Error("tenant_not_found");
    quotaTotal = tenant.photo_quota ?? 300;
    existingSkus = catalog.products.map((p) => p.sku);
    photosInUse = new Set(catalog.products.flatMap((p) => p.imageUrls)).size;
  } catch (e) {
    errorBox.textContent = e instanceof Error ? e.message : "Error";
    errorBox.classList.remove("hidden");
    return;
  }
  panel.classList.remove("hidden");

  let cells: string[][] = [];
  let rows: BulkRow[] = [];
  let files: File[] = [];
  let excluded = new Set<number>();
  let match: PhotoMatch = {
    byLine: new Map(),
    orphanFiles: [],
    linesWithoutPhoto: [],
    tooMany: [],
  };
  let issues: BulkIssue[] = [];
  let state: BulkState = newBulkState(tenantId, "");
  let running = false;
  let paused = false;
  const counts = { created: 0, updated: 0, failed: 0 };

  const summary = el<HTMLElement>("bulk-summary");
  const step2 = el<HTMLElement>("bulk-step-2");
  const step3 = el<HTMLElement>("bulk-step-3");
  const startBtn = el<HTMLButtonElement>("btn-bulk-start");
  const quotaBox = el<HTMLElement>("bulk-quota");
  const issuesBox = el<HTMLElement>("bulk-issues");
  const progressBox = el<HTMLElement>("bulk-progress");
  const notes = el<HTMLElement>("bulk-notes");
  const pauseBtn = el<HTMLButtonElement>("btn-bulk-pause");
  const resumeBtn = el<HTMLButtonElement>("btn-bulk-resume");
  const publishLink = el<HTMLAnchorElement>("bulk-publish");

  const activeRows = (): BulkRow[] => rows.filter((r) => !excluded.has(r.line));
  const fileByName = (): Map<string, File> => {
    const m = new Map<string, File>();
    for (const f of files) m.set(f.name, f);
    return m;
  };
  /** Las fotos que de verdad hacen falta: las que quedaron emparejadas con una fila. */
  const neededFiles = (): BulkFile[] => {
    const byName = fileByName();
    const names = new Set<string>();
    for (const row of activeRows()) {
      for (const p of match.byLine.get(row.line) ?? []) names.add(p.file);
    }
    return [...names].flatMap((n) => {
      const f = byName.get(n);
      return f ? [{ name: n, size: f.size }] : [];
    });
  };

  function save(): void {
    if (state.listHash === "") return;
    try {
      localStorage.setItem(
        storageKey(tenantId, state.listHash),
        serializeState(state),
      );
    } catch {
      // Sin espacio o navegador privado: la carga sigue, solo no se podrá reanudar.
    }
  }

  function loadSaved(hash: string): void {
    const text = localStorage.getItem(storageKey(tenantId, hash));
    const saved = text === null ? null : parseState(text);
    state = saved ?? newBulkState(tenantId, hash);
    const box = el<HTMLElement>("bulk-resume");
    if (
      saved &&
      (saved.savedLines.length > 0 || Object.keys(saved.photos).length > 0)
    ) {
      box.textContent = resumeText(saved);
      box.classList.remove("hidden");
    } else {
      box.classList.add("hidden");
    }
  }

  function recompute(): void {
    const active = activeRows();
    match = matchPhotos(
      active,
      files.map((f) => f.name),
    );
    issues = reviewBulk(active, match, existingSkus);
    paintSummary();
    paintReview();
  }

  function paintSummary(): void {
    const left = Math.max(0, quotaTotal - photosInUse);
    summary.textContent =
      `${rows.length} productos · ${files.length} fotos · ` +
      `tope del negocio: ${quotaTotal} fotos (quedan ${left})`;
  }

  function paintReview(): void {
    if (rows.length === 0) {
      step2.classList.add("hidden");
      return;
    }
    step2.classList.remove("hidden");
    const left = Math.max(0, quotaTotal - photosInUse);
    const pending = pendingUploads(state, neededFiles()).length;
    const quota = quotaText(left, pending);
    quotaBox.classList.toggle("hidden", quota === null);
    quotaBox.textContent = quota ?? "";

    const loadable = activeRows().filter(
      (r) => !issues.some((i) => i.line === r.line && i.kind === "row_error"),
    );
    startBtn.disabled = loadable.length === 0 || quota !== null || running;
    startBtn.textContent = `Cargar ${loadable.length} productos`;

    issuesBox.replaceChildren();
    for (const kind of GROUP_ORDER) {
      const group = issues.filter((i) => i.kind === kind);
      if (group.length === 0) continue;
      const det = document.createElement("details");
      det.open = kind === "row_error" || kind === "no_photo";
      const sum = document.createElement("summary");
      sum.className = "cursor-pointer text-sm font-semibold";
      sum.textContent = issueGroupTitle(kind, group.length);
      det.append(sum);
      const list = document.createElement("ul");
      list.className = "mt-2 space-y-2 text-sm";
      for (const issue of group) list.append(issueItem(issue));
      det.append(list);
      issuesBox.append(det);
    }
    // Las filas con error que se dejan fuera siguen visibles para volver a incluirlas.
    for (const line of excluded) {
      const row = rows.find((r) => r.line === line);
      if (!row) continue;
      const p = document.createElement("p");
      p.className = "text-sm text-[var(--color-ink-soft)]";
      p.textContent = `Fila ${line} (${row.name || row.sku}): no se carga. `;
      const back = document.createElement("button");
      back.type = "button";
      back.className = "font-semibold underline";
      back.textContent = "Volver a incluirla";
      back.addEventListener("click", () => {
        excluded.delete(line);
        recompute();
      });
      p.append(back);
      issuesBox.append(p);
    }
  }

  function field(
    row: BulkRow,
    key: "name" | "price" | "category",
    label: string,
  ): HTMLElement {
    const wrap = document.createElement("label");
    wrap.className = "block text-xs font-semibold";
    wrap.textContent = label;
    const input = document.createElement("input");
    input.className =
      "mt-1 block min-h-11 w-full rounded-md border border-[var(--color-line)] px-2 text-sm font-normal";
    input.value = row[key];
    input.addEventListener("change", () => {
      row[key] = input.value;
      recompute();
    });
    wrap.append(input);
    return wrap;
  }

  function issueItem(issue: BulkIssue): HTMLElement {
    const li = document.createElement("li");
    const where = issue.line === null ? "" : `Fila ${issue.line}: `;
    const text = document.createElement("p");
    text.textContent = `${where}${issue.detail}`;
    li.append(text);
    const row =
      issue.line === null ? undefined : rows.find((r) => r.line === issue.line);
    if (row && issue.kind === "row_error") {
      const grid = document.createElement("div");
      grid.className = "mt-1 grid gap-2 sm:grid-cols-3";
      grid.append(
        field(row, "name", "Nombre"),
        field(row, "price", "Precio"),
        field(row, "category", "Categoría"),
      );
      const skip = document.createElement("button");
      skip.type = "button";
      skip.className =
        "mt-1 min-h-11 rounded-md border border-[var(--color-line)] px-3 text-sm font-semibold hover:border-[var(--color-accent)]";
      skip.textContent = "No cargar";
      skip.addEventListener("click", () => {
        excluded.add(row.line);
        recompute();
      });
      li.append(grid, skip);
    }
    return li;
  }

  function paintProgress(): void {
    const needed = neededFiles();
    const p = progress(state, activeRows(), needed);
    progressBox.textContent = progressText(p);
    const photos = el<HTMLProgressElement>("bulk-bar-photos");
    const rowsBar = el<HTMLProgressElement>("bulk-bar-rows");
    photos.max = Math.max(1, p.photosTotal);
    photos.value = p.photosDone;
    rowsBar.max = Math.max(1, p.rowsTotal);
    rowsBar.value = p.rowsDone;
  }

  function setNote(text: string): void {
    notes.textContent = text;
  }

  async function uploadAll(): Promise<void> {
    const byName = fileByName();
    const queue = pendingUploads(state, neededFiles());
    let next = 0;
    const unreadable = new Set<string>();
    async function worker(): Promise<void> {
      while (!paused && state.stoppedBy === null) {
        const item = queue[next++];
        if (!item) return;
        const file = byName.get(item.name);
        if (!file) continue;
        try {
          const url = await uploadCatalogPhoto(tenantId, file);
          state = applyUpload(state, photoKey(item.name, item.size), url);
          save();
          paintProgress();
        } catch (e) {
          if (e instanceof PhotoError) {
            unreadable.add(item.name);
          } else if (
            e instanceof Error &&
            e.message === "photo_quota_reached"
          ) {
            state = applyQuotaStop(state);
            save();
            setNote(uploadErrorText("photo_quota_reached"));
          } else {
            unreadable.add(item.name);
          }
        }
      }
    }
    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
    if (unreadable.size > 0 && state.stoppedBy === null) {
      setNote(
        `No se pudieron subir ${unreadable.size} fotos (${[...unreadable].slice(0, 3).join(", ")}…). ` +
          uploadErrorText("upload_failed"),
      );
    }
  }

  function inputFor(row: BulkRow): ReturnType<typeof toProductInput> {
    const urls: string[] = [];
    const colors: Record<string, string> = {};
    const byName = fileByName();
    for (const p of match.byLine.get(row.line) ?? []) {
      const f = byName.get(p.file);
      const url = f ? state.photos[photoKey(p.file, f.size)] : undefined;
      if (url === undefined) continue;
      urls.push(url);
      if (p.color !== null) colors[url] = p.color;
    }
    return toProductInput(row, urls, colors);
  }

  async function saveRows(): Promise<void> {
    while (!paused && state.stoppedBy === null) {
      const failedLines = new Set(Object.keys(state.failed).map(Number));
      const batch = nextRowBatch(
        state,
        activeRows().filter((r) => !failedLines.has(r.line)),
        match,
        neededFiles(),
      );
      if (batch.length === 0) return;
      const before = state.savedLines.length;
      const failedBefore = Object.keys(state.failed).length;
      try {
        const result = await importCatalog(
          tenantId,
          batch.map(inputFor),
          false,
        );
        const errors = result.rows.filter((r) => r.status === "error");
        if (result.status === "rejected") {
          // Todo o nada: se marcan solo las filas con error y se vuelve a enviar el resto.
          if (errors.length === 0) throw new Error("import_rejected");
          state = applyRowResults(state, errors, batch);
        } else {
          state = applyRowResults(state, result.rows, batch);
          counts.created += result.counts.created;
          counts.updated += result.counts.updated + result.counts.unchanged;
        }
        counts.failed = Object.keys(state.failed).length;
      } catch (e) {
        const row = (e as RowError).row;
        const line = row === undefined ? undefined : batch[row - 1]?.line;
        if (line === undefined) throw e;
        state = {
          ...state,
          failed: {
            ...state.failed,
            [line]: e instanceof Error ? e.message : "invalid_row",
          },
        };
        counts.failed = Object.keys(state.failed).length;
      }
      save();
      paintProgress();
      // Sin avance (ni guardadas ni con error nuevo): parar en vez de repetir el mismo lote.
      if (
        state.savedLines.length === before &&
        Object.keys(state.failed).length === failedBefore
      ) {
        return;
      }
    }
  }

  async function run(): Promise<void> {
    if (running) return;
    running = true;
    paused = false;
    resumeBtn.classList.add("hidden");
    pauseBtn.classList.remove("hidden");
    pauseBtn.disabled = false;
    publishLink.classList.add("hidden");
    step3.classList.remove("hidden");
    setNote("");
    paintProgress();
    try {
      await uploadAll();
      await saveRows();
    } catch (e) {
      setNote(
        e instanceof Error
          ? uploadErrorText(e.message)
          : "Algo falló. Pulsa «Seguir donde quedó».",
      );
      paused = true;
    }
    running = false;
    pauseBtn.classList.add("hidden");
    const left = activeRows().filter(
      (r) => !state.savedLines.includes(r.line),
    ).length;
    if (!paused && state.stoppedBy === null && left === 0) {
      progressBox.textContent = doneText(counts);
      publishLink.classList.remove("hidden");
      publishLink.classList.add("inline-flex");
    } else {
      resumeBtn.classList.remove("hidden");
      if (notes.textContent === "") {
        setNote(
          `Faltan ${left} productos por guardar${Object.keys(state.failed).length > 0 ? `; ${Object.keys(state.failed).length} con error` : ""}.`,
        );
      }
    }
    paintReview();
  }

  function useCells(next: string[][]): void {
    cells = next;
    const read = readBulkList(cells);
    rows = read.rows;
    excluded = new Set();
    loadSaved(hashCells(cells));
    if (read.unknownColumns.length > 0) {
      setNote(`Columnas que no se usan: ${read.unknownColumns.join(", ")}.`);
    }
    recompute();
  }

  async function chooseList(file: File | undefined): Promise<void> {
    if (!file) return;
    try {
      useCells(await readListFile(file));
    } catch {
      summary.textContent =
        "No se pudo leer ese archivo. Guárdalo como .xlsx o .csv e inténtalo otra vez.";
    }
  }

  function addFiles(list: FileList | File[] | null): void {
    const incoming = Array.from(list ?? []).filter((f) =>
      /\.(jpe?g|png|webp|heic)$/i.test(f.name),
    );
    const byName = fileByName();
    for (const f of incoming) byName.set(f.name, f);
    files = [...byName.values()];
    recompute();
  }

  const listInput = el<HTMLInputElement>("bulk-list-file");
  el<HTMLButtonElement>("btn-bulk-list").addEventListener("click", () =>
    listInput.click(),
  );
  listInput.addEventListener("change", () => {
    const f = listInput.files?.[0];
    listInput.value = "";
    void chooseList(f);
  });
  el<HTMLButtonElement>("btn-bulk-paste").addEventListener("click", () => {
    const text = el<HTMLTextAreaElement>("bulk-paste").value;
    if (text.trim() !== "") useCells(parseDelimited(text));
  });
  const photoInput = el<HTMLInputElement>("bulk-photos-files");
  const dirInput = el<HTMLInputElement>("bulk-photos-dir");
  dirInput.setAttribute("webkitdirectory", "");
  el<HTMLButtonElement>("btn-bulk-photos").addEventListener("click", () =>
    photoInput.click(),
  );
  el<HTMLButtonElement>("btn-bulk-dir").addEventListener("click", () =>
    dirInput.click(),
  );
  for (const input of [photoInput, dirInput]) {
    input.addEventListener("change", () => {
      addFiles(input.files);
      input.value = "";
    });
  }
  const dropTargets: [string, (files: FileList) => void][] = [
    [
      "bulk-list-drop",
      (fl) => {
        void chooseList(fl[0]);
      },
    ],
    ["bulk-photos-drop", (fl) => addFiles(fl)],
  ];
  for (const [boxId, handle] of dropTargets) {
    const box = el<HTMLElement>(boxId);
    box.addEventListener("dragover", (ev) => ev.preventDefault());
    box.addEventListener("drop", (ev) => {
      ev.preventDefault();
      if (ev.dataTransfer?.files) handle(ev.dataTransfer.files);
    });
  }

  startBtn.addEventListener("click", () => {
    // Un tope alcanzado antes se vuelve a probar: quizá la agencia ya lo subió en la ficha.
    state = { ...state, stoppedBy: null };
    void run();
  });
  resumeBtn.addEventListener("click", () => {
    state = { ...state, stoppedBy: null, failed: {} };
    void run();
  });
  pauseBtn.addEventListener("click", () => {
    paused = true;
    pauseBtn.disabled = true;
    setNote("Pausando al terminar lo que está en curso…");
  });
}
