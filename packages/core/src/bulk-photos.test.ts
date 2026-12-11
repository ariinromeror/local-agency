import { describe, expect, it } from "vitest";
import { readBulkList, type BulkRow } from "./bulk-list.js";
import { matchPhotos, reviewBulk } from "./bulk-photos.js";

function row(over: Partial<BulkRow>): BulkRow {
  return {
    line: 2,
    sku: "JEAN-001",
    name: "Jean",
    price: "10",
    salePrice: "",
    category: "Ropa",
    colors: [],
    sizes: [],
    stock: "",
    description: "",
    photoNames: [],
    ...over,
  };
}

describe("matchPhotos", () => {
  it("empareja SKU, SKU-n y SKU-color sin importar caja ni extensión", () => {
    const rows = [row({ colors: ["Negro", "Azul"] })];
    const m = matchPhotos(rows, [
      "JEAN-001.JPG",
      "jean-001-2.jpeg",
      "JEAN-001-negro.jpg",
    ]);
    expect(m.byLine.get(2)).toEqual([
      { file: "JEAN-001.JPG", color: null },
      { file: "jean-001-2.jpeg", color: null },
      { file: "JEAN-001-negro.jpg", color: "Negro" },
    ]);
    expect(m.orphanFiles).toEqual([]);
  });

  it("manda a huérfanas las fotos sin SKU y empareja con tildes", () => {
    const rows = [row({ line: 3, sku: "JEAN-002" })];
    const m = matchPhotos(rows, ["IMG_1234.jpg", "Jéan-002.png"]);
    expect(m.orphanFiles).toEqual(["IMG_1234.jpg"]);
    expect(m.byLine.get(3)).toEqual([{ file: "Jéan-002.png", color: null }]);
  });

  it("acepta SKU_ con guion bajo y las cinco extensiones", () => {
    const rows = [row({ sku: "A1" })];
    const m = matchPhotos(rows, [
      "A1_1.png",
      "A1.webp",
      "A1-3.HEIC",
      "A1-4.txt",
    ]);
    expect(m.byLine.get(2)?.map((x) => x.file)).toEqual([
      "A1.webp",
      "A1_1.png",
      "A1-3.HEIC",
    ]);
    expect(m.orphanFiles).toEqual(["A1-4.txt"]);
  });

  it("usa la columna foto aunque exista SKU.jpg", () => {
    const rows = [row({ photoNames: ["a.jpg", "B"] })];
    const m = matchPhotos(rows, ["JEAN-001.jpg", "a.jpg", "b.PNG"]);
    expect(m.byLine.get(2)?.map((x) => x.file)).toEqual(["a.jpg", "b.PNG"]);
    expect(m.orphanFiles).toEqual(["JEAN-001.jpg"]);
  });

  it("toma las 6 primeras en orden natural y avisa tooMany", () => {
    const rows = [row({})];
    const names = Array.from({ length: 8 }, (_, i) => `JEAN-001-${8 - i}.jpg`);
    names.push("jean-001-10.jpg");
    const m = matchPhotos(rows, names);
    expect(m.tooMany).toEqual([2]);
    expect(m.byLine.get(2)?.map((x) => x.file)).toEqual([
      "JEAN-001-1.jpg",
      "JEAN-001-2.jpg",
      "JEAN-001-3.jpg",
      "JEAN-001-4.jpg",
      "JEAN-001-5.jpg",
      "JEAN-001-6.jpg",
    ]);
  });

  it("no repite un archivo en otra fila y lista filas sin foto", () => {
    const rows = [
      row({ line: 2, sku: "A1", photoNames: ["x.jpg"] }),
      row({ line: 3, sku: "A2", photoNames: ["x.jpg"] }),
      row({ line: 4, sku: "A3" }),
    ];
    const m = matchPhotos(rows, ["x.jpg"]);
    expect(m.byLine.get(2)).toHaveLength(1);
    expect(m.byLine.has(3)).toBe(false);
    expect(m.linesWithoutPhoto).toEqual([3, 4]);
  });

  it("empareja 500 filas y 1400 nombres en menos de 200 ms", () => {
    const rows = Array.from({ length: 500 }, (_, i) =>
      row({ line: i + 2, sku: `P-${i}` }),
    );
    const names = Array.from(
      { length: 1400 },
      (_, i) => `P-${i % 500}-${Math.floor(i / 500) + 1}.jpg`,
    );
    const t0 = performance.now();
    const m = matchPhotos(rows, names);
    expect(performance.now() - t0).toBeLessThan(200);
    expect(m.byLine.size).toBe(500);
  });
});

describe("reviewBulk", () => {
  const { rows } = readBulkList([
    ["sku", "nombre", "precio", "categoria"],
    ["A-1", "Uno", "5", "Ropa"],
    ["A-1", "Repetido", "5", "Ropa"],
    ["A-3", "Sin precio", "", "Ropa"],
    ["A-4", "Existe", "7", "Ropa"],
  ]);

  it("marca repetidos, errores de fila, existentes, fotos y huérfanas", () => {
    const match = matchPhotos(rows, ["A-1.jpg", "A-4.jpg", "suelta.jpg"]);
    const issues = reviewBulk(rows, match, ["A-4"]);
    const kinds = issues.map((i) => `${i.kind}:${i.line}`);
    expect(kinds).toContain("duplicate_sku:3");
    expect(kinds).toContain("row_error:4");
    expect(kinds).toContain("exists:5");
    expect(kinds).toContain("no_photo:4");
    expect(kinds).toContain("orphan_photo:null");
    expect(kinds).not.toContain("row_error:2");
  });

  it("avisa too_many_photos", () => {
    const r = [row({ sku: "A1" })];
    const names = Array.from({ length: 7 }, (_, i) => `A1-${i + 1}.jpg`);
    const issues = reviewBulk(r, matchPhotos(r, names), []);
    expect(issues.some((i) => i.kind === "too_many_photos")).toBe(true);
  });
});
