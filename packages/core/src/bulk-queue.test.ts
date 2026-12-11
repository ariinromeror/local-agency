import { describe, expect, it } from "vitest";
import type { BulkRow } from "./bulk-list.js";
import type { PhotoMatch } from "./bulk-photos.js";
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
} from "./bulk-queue.js";

function row(line: number, extra: Partial<BulkRow> = {}): BulkRow {
  return {
    line,
    sku: `P-${line}`,
    name: `Producto ${line}`,
    price: "10",
    salePrice: "",
    category: "Ropa",
    colors: [],
    sizes: [],
    stock: "",
    description: "",
    photoNames: [],
    ...extra,
  };
}

function build(n: number) {
  const rows = Array.from({ length: n }, (_, i) => row(i + 2));
  const files = rows.map((r) => ({ name: `${r.sku}.jpg`, size: 100 + r.line }));
  const match: PhotoMatch = {
    byLine: new Map(
      rows.map((r) => [r.line, [{ file: `${r.sku}.jpg`, color: null }]]),
    ),
    orphanFiles: [],
    linesWithoutPhoto: [],
    tooMany: [],
  };
  return { rows, files, match };
}

function uploadAll(
  state: ReturnType<typeof newBulkState>,
  files: { name: string; size: number }[],
) {
  let s = state;
  for (const f of files)
    s = applyUpload(s, photoKey(f.name, f.size), `https://x/${f.name}`);
  return s;
}

describe("cola de carga masiva", () => {
  it("al empezar todo está pendiente y subir una foto la saca de pendientes", () => {
    const { files } = build(3);
    const s0 = newBulkState("t1", "h1");
    expect(pendingUploads(s0, files)).toHaveLength(3);
    const s1 = applyUpload(
      s0,
      photoKey(files[0]!.name, files[0]!.size),
      "https://x/a",
    );
    expect(pendingUploads(s1, files)).toHaveLength(2);
    expect(pendingUploads(s0, files)).toHaveLength(3); // sin mutar
  });

  it("la misma foto con otro tamaño sigue pendiente", () => {
    const s = applyUpload(newBulkState("t", "h"), photoKey("a.jpg", 10), "u");
    expect(pendingUploads(s, [{ name: "a.jpg", size: 11 }])).toHaveLength(1);
    expect(pendingUploads(s, [{ name: "a.jpg", size: 10 }])).toHaveLength(0);
  });

  it("nextRowBatch no da filas con fotos sin subir ni filas ya guardadas, máx. 50", () => {
    const { rows, files, match } = build(120);
    let s = uploadAll(newBulkState("t", "h"), files.slice(0, 60));
    s = applyRowResults(s, [{ row: 1, status: "created" }], [rows[0]!]);
    const batch = nextRowBatch(s, rows, match, files);
    expect(batch).toHaveLength(50);
    expect(batch.some((r) => r.line === rows[0]!.line)).toBe(false);
    expect(batch.every((r) => r.line <= rows[59]!.line)).toBe(true);
    expect(nextRowBatch(newBulkState("t", "h"), rows, match, files)).toEqual(
      [],
    );
  });

  it("corte y reanudación: ninguna fila sale dos veces en 500 filas", () => {
    const { rows, files, match } = build(500);
    let s = uploadAll(newBulkState("t", "h"), files);
    const seen: number[] = [];
    let cut = false;
    for (;;) {
      const batch = nextRowBatch(s, rows, match, files);
      if (batch.length === 0) break;
      seen.push(...batch.map((r) => r.line));
      s = applyRowResults(
        s,
        batch.map((_, i) => ({ row: i + 1, status: "created" })),
        batch,
      );
      if (!cut && seen.length === 250) {
        cut = true;
        const back = parseState(serializeState(s));
        expect(back).not.toBeNull();
        s = back!;
        expect(nextRowBatch(s, rows, match, files)[0]!.line).toBe(
          rows[250]!.line,
        );
      }
    }
    expect(seen).toHaveLength(500);
    expect(new Set(seen).size).toBe(500);
    expect(progress(s, rows, files).rowsDone).toBe(500);
  });

  it("error de fila queda en failed; created, updated y unchanged se guardan", () => {
    const { rows } = build(4);
    const s = applyRowResults(
      newBulkState("t", "h"),
      [
        { row: 1, status: "created" },
        { row: 2, status: "updated" },
        { row: 3, status: "unchanged" },
        { row: 4, status: "error", error: "invalid_sale_price" },
      ],
      rows,
    );
    expect(s.savedLines).toEqual([rows[0]!.line, rows[1]!.line, rows[2]!.line]);
    expect(s.failed).toEqual({ [rows[3]!.line]: "invalid_sale_price" });
  });

  it("al reintentar una fila fallida que luego se guarda, sale de failed", () => {
    const { rows } = build(1);
    let s = applyRowResults(
      newBulkState("t", "h"),
      [{ row: 1, status: "error", error: "x" }],
      rows,
    );
    s = applyRowResults(s, [{ row: 1, status: "created" }], rows);
    expect(s.failed).toEqual({});
    expect(s.savedLines).toEqual([rows[0]!.line]);
  });

  it("tope de fotos: detiene filas y subidas", () => {
    const { rows, files, match } = build(5);
    let s = uploadAll(newBulkState("t", "h"), files.slice(0, 2));
    s = applyQuotaStop(s);
    expect(s.stoppedBy).toBe("photo_quota_reached");
    expect(nextRowBatch(s, rows, match, files)).toEqual([]);
    expect(pendingUploads(s, files)).toEqual([]);
  });

  it("parseState rechaza basura y formas distintas", () => {
    expect(parseState("basura")).toBeNull();
    expect(parseState(JSON.stringify({ a: 1 }))).toBeNull();
    expect(
      parseState(
        JSON.stringify({
          tenantId: "t",
          listHash: "h",
          photos: [],
          savedLines: [],
          failed: {},
          stoppedBy: null,
        }),
      ),
    ).toBeNull();
  });

  it("toProductInput convierte precio, tallas, colores y stock vacío", () => {
    const r = row(2, {
      price: "18,50",
      salePrice: "15",
      sizes: ["M", "S"],
      colors: ["Negro", "Azul"],
      stock: "",
      description: "Linda",
    });
    const input = toProductInput(r, ["https://x/a", "https://x/b"], {
      "https://x/b": "Azul",
    });
    expect(input.priceMinor).toBe(1850);
    expect(input.salePriceMinor).toBe(1500);
    expect(input.options).toEqual({
      Opciones: ["S", "M"],
      Colores: ["Negro", "Azul"],
    });
    expect(input.stock).toBeNull();
    expect(input.imageUrls).toEqual(["https://x/a", "https://x/b"]);
    expect(input.imageColors).toEqual({ "https://x/b": "Azul" });
    expect(input.sku).toBe("P-2");
    expect(toProductInput(row(3, { stock: "7" }), [], {}).stock).toBe(7);
  });
});
