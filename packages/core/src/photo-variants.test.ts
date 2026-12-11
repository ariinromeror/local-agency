import { describe, expect, it } from "vitest";
import {
  PHOTO_WIDTHS,
  isOwnMediaUrl,
  newPhotoStem,
  photoSrcset,
  variantKey,
  variantKeys,
  variantUrl,
} from "./photo-variants.js";

const BASE = "https://media.mimbri.com";

describe("nombres de las tres versiones", () => {
  it("usa 400, 800 y 1600", () => {
    expect([...PHOTO_WIDTHS]).toEqual([400, 800, 1600]);
  });
  it("arma el sello y la llave", () => {
    const stem = newPhotoStem(1700000000000, "abc123");
    expect(stem).toBe("1700000000000-abc123");
    expect(variantKey("t1", stem, 800, "webp")).toBe(
      "t1/1700000000000-abc123-800.webp",
    );
    expect(variantKey("t1", stem, 400, "jpg")).toBe(
      "t1/1700000000000-abc123-400.jpg",
    );
  });
});

describe("variantUrl", () => {
  it("cambia el ancho y conserva la extensión", () => {
    expect(variantUrl(`${BASE}/t1/123-abc-800.webp`, 400)).toBe(
      `${BASE}/t1/123-abc-400.webp`,
    );
    expect(variantUrl(`${BASE}/t1/123-abc-800.jpg`, 1600)).toBe(
      `${BASE}/t1/123-abc-1600.jpg`,
    );
  });
  it("da null con una URL de Supabase", () => {
    expect(
      variantUrl(
        "https://x.supabase.co/storage/v1/object/public/p/t1/a.jpg",
        400,
      ),
    ).toBeNull();
  });
});

describe("photoSrcset", () => {
  it("da srcset en las fotos de R2", () => {
    const r = photoSrcset(`${BASE}/t1/123-abc-800.webp`);
    expect(r.src).toBe(`${BASE}/t1/123-abc-800.webp`);
    expect(r.srcset).toBe(
      `${BASE}/t1/123-abc-400.webp 400w, ${BASE}/t1/123-abc-800.webp 800w, ${BASE}/t1/123-abc-1600.webp 1600w`,
    );
  });
  it("da srcset null en las de Supabase", () => {
    const u = "https://x.supabase.co/storage/v1/object/public/p/t1/a.jpg";
    expect(photoSrcset(u)).toEqual({ src: u, srcset: null });
  });
});

describe("isOwnMediaUrl", () => {
  it("acepta la buena", () => {
    expect(
      isOwnMediaUrl(BASE, "t1", `${BASE}/t1/1700-abc.d_1-800.webp`),
    ).toBeNull();
    expect(isOwnMediaUrl(BASE, "t1", `${BASE}/t1/1700-abc.d-800.webp`)).toEqual(
      {
        stem: "1700-abc.d",
        ext: "webp",
      },
    );
    expect(isOwnMediaUrl(BASE, "t1", `${BASE}/t1/x-800.jpg`)).toEqual({
      stem: "x",
      ext: "jpg",
    });
  });
  it.each([
    `${BASE}/t1/../t2/x-800.webp`,
    `${BASE}/t1/x-800.webp?a=1`,
    `${BASE}/t1/x-800.webp#a`,
    `${BASE}/t2/x-800.webp`,
    `${BASE}/t1/x-800.webp.exe`,
    `https://evil.com/t1/x-800.webp`,
    `${BASE}/t1/..-800.webp`,
    `${BASE}/t1/x-400.webp`,
  ])("rechaza %s", (u) => {
    expect(isOwnMediaUrl(BASE, "t1", u)).toBeNull();
  });
});

describe("variantKeys", () => {
  it("da las tres claves de una foto de 800", () => {
    expect(variantKeys("t/1-a-800.jpg")).toEqual([
      "t/1-a-400.jpg",
      "t/1-a-800.jpg",
      "t/1-a-1600.jpg",
    ]);
  });
  it("devuelve vacío si no es una clave de 800", () => {
    expect(variantKeys("t/foto.jpg")).toEqual([]);
  });
});
