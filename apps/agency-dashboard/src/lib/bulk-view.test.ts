import { describe, expect, it } from "vitest";
import {
  doneText,
  hashCells,
  parseDelimited,
  issueGroupTitle,
  progressText,
  quotaText,
  resumeText,
  uploadErrorText,
} from "./bulk-view";

describe("textos de la carga masiva", () => {
  it("avance con fotos y productos", () => {
    expect(
      progressText({
        photosDone: 340,
        photosTotal: 1400,
        rowsDone: 100,
        rowsTotal: 497,
      }),
    ).toBe("Subiendo fotos 340 de 1400 · Guardando productos 100 de 497");
  });

  it("titula cada grupo de avisos con su cuenta", () => {
    expect(issueGroupTitle("no_photo", 12)).toBe("Sin foto (12)");
    expect(issueGroupTitle("orphan_photo", 5)).toBe("Fotos sin producto (5)");
    expect(issueGroupTitle("row_error", 3)).toBe("Con error (3)");
    expect(issueGroupTitle("duplicate_sku", 1)).toBe("SKU repetido (1)");
    expect(issueGroupTitle("exists", 40)).toBe(
      "Ya existen, se actualizan (40)",
    );
    expect(issueGroupTitle("too_many_photos", 2)).toBe("Más de 6 fotos (2)");
  });

  it("avisa cuando las fotos no caben en el tope", () => {
    expect(quotaText(100, 1400)).toBe(
      "Este negocio solo puede subir 100 fotos más. Sube su tope en la ficha.",
    );
    expect(quotaText(1, 5)).toBe(
      "Este negocio solo puede subir 1 foto más. Sube su tope en la ficha.",
    );
    expect(quotaText(2000, 1400)).toBeNull();
  });

  it("dice cómo terminó", () => {
    expect(doneText({ created: 450, updated: 47, failed: 0 })).toBe(
      "Listo: 450 creados, 47 actualizados, 0 con error",
    );
  });

  it("explica la carga a medias", () => {
    expect(
      resumeText({
        photos: { "a|1": "u", "b|1": "u" },
        savedLines: [2, 3, 4],
      }),
    ).toBe(
      "Hay una carga a medias (2 fotos, 3 productos). Vuelve a elegir la carpeta de fotos para seguir.",
    );
  });

  it("traduce los errores de subida", () => {
    expect(uploadErrorText("photo_quota_reached")).toBe(
      "Este negocio llegó a su tope de fotos. Sube su tope en la ficha y sigue donde quedó.",
    );
    expect(uploadErrorText("photo_too_large")).toContain("pesa demasiado");
    expect(uploadErrorText("upload_failed")).toContain("conexión");
  });
});

describe("leer la lista como texto", () => {
  it("separa por coma, punto y coma o tabulador y respeta comillas", () => {
    expect(parseDelimited('sku,nombre\nA-1,"Camisa, azul"\n')).toEqual([
      ["sku", "nombre"],
      ["A-1", "Camisa, azul"],
    ]);
    expect(parseDelimited("sku;nombre\r\nA-1;Falda")).toEqual([
      ["sku", "nombre"],
      ["A-1", "Falda"],
    ]);
    expect(parseDelimited("sku\tnombre\nA-1\tGorra")).toEqual([
      ["sku", "nombre"],
      ["A-1", "Gorra"],
    ]);
  });

  it("la misma lista da siempre la misma huella y otra lista, otra", () => {
    const a = [["sku"], ["A-1"]];
    expect(hashCells(a)).toBe(hashCells([["sku"], ["A-1"]]));
    expect(hashCells(a)).not.toBe(hashCells([["sku"], ["A-2"]]));
  });
});
