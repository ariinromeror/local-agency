import { describe, expect, it } from "vitest";
import { imgAttrs } from "./photo-attrs";

const R2 = "https://media.mimbri.com/boutique-aurora/abc-123-800.webp";
const SUPA =
  "https://x.supabase.co/storage/v1/object/public/catalog/boutique-aurora/a.jpg";
const base = {
  sizes: "(min-width: 1024px) 25vw, 50vw",
  width: 800,
  height: 800,
};

describe("imgAttrs", () => {
  it("foto de R2: srcset 400w/800w/1600w y el sizes recibido", () => {
    const a = imgAttrs(R2, { ...base, priority: false });
    expect(a.src).toBe(R2);
    expect(a.srcset).toBe(
      "https://media.mimbri.com/boutique-aurora/abc-123-400.webp 400w, https://media.mimbri.com/boutique-aurora/abc-123-800.webp 800w, https://media.mimbri.com/boutique-aurora/abc-123-1600.webp 1600w",
    );
    expect(a.sizes).toBe(base.sizes);
  });

  it("foto de Supabase: sin srcset ni sizes", () => {
    const a = imgAttrs(SUPA, { ...base, priority: false });
    expect(a.src).toBe(SUPA);
    expect(a.srcset).toBeUndefined();
    expect(a.sizes).toBeUndefined();
  });

  it("priority: eager + fetchpriority high; si no, lazy", () => {
    const p = imgAttrs(R2, { ...base, priority: true });
    expect(p.loading).toBe("eager");
    expect(p.fetchpriority).toBe("high");
    const l = imgAttrs(R2, { ...base, priority: false });
    expect(l.loading).toBe("lazy");
    expect(l.fetchpriority).toBeUndefined();
  });

  it("siempre width, height y decoding async", () => {
    const a = imgAttrs(SUPA, {
      ...base,
      width: 800,
      height: 600,
      priority: false,
    });
    expect(a.width).toBe(800);
    expect(a.height).toBe(600);
    expect(a.decoding).toBe("async");
  });
});
