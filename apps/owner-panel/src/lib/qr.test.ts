import { describe, expect, it } from "vitest";
import { drawQr, qrMatrix, qrPath, qrPngSize } from "./qr.js";

const URL_TEXT = "https://boutique-aurora.pages.dev";

function darkCount(m: boolean[][]): number {
  return m.flat().filter(Boolean).length;
}

describe("qrMatrix", () => {
  it("is square, of side 17 + 4v, with the finder pattern in the top-left corner", () => {
    const m = qrMatrix(URL_TEXT);
    expect(m.every((row) => row.length === m.length)).toBe(true);
    expect((m.length - 17) % 4).toBe(0);
    expect(m[0]?.slice(0, 7)).toEqual(Array(7).fill(true));
  });
});

describe("qrPath", () => {
  it("adds a 4-module margin and draws one square per dark module", () => {
    const m = qrMatrix(URL_TEXT);
    const { size, d } = qrPath(m);
    expect(size).toBe(m.length + 8);
    expect(d.split("h1v1h-1z").length - 1).toBe(darkCount(m));
    expect(d.startsWith("M4 4h1v1h-1z")).toBe(true);
  });
});

describe("qrPngSize", () => {
  it.each([21, 25, 29, 33])(
    "%i modules → at least 1024 px, whole scale",
    (n) => {
      const { scale, px } = qrPngSize(n);
      expect(px).toBeGreaterThanOrEqual(1024);
      expect(px % (n + 8)).toBe(0);
      expect(px).toBe(scale * (n + 8));
    },
  );
});

describe("drawQr", () => {
  it("paints everything white, then each dark module black with the margin", () => {
    const m = qrMatrix(URL_TEXT);
    const fills: { color: unknown; rect: number[] }[] = [];
    const ctx = {
      fillStyle: "" as string | CanvasGradient | CanvasPattern,
      fillRect(x: number, y: number, w: number, h: number) {
        fills.push({ color: this.fillStyle, rect: [x, y, w, h] });
      },
    };
    drawQr(ctx, m, 10);
    const full = (m.length + 8) * 10;
    expect(fills[0]).toEqual({ color: "#ffffff", rect: [0, 0, full, full] });
    const blacks = fills.slice(1);
    expect(blacks).toHaveLength(darkCount(m));
    expect(blacks.every((f) => f.color === "#000000")).toBe(true);
    expect(blacks[0]?.rect).toEqual([40, 40, 10, 10]);
  });
});
