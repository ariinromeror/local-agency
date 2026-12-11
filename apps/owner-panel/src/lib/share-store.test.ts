import { describe, expect, it, vi } from "vitest";
import {
  copyLink,
  qrFileName,
  shareLink,
  shareStatusText,
} from "./share-store.js";

const URL_TEXT = "https://boutique-aurora.pages.dev";

describe("copyLink", () => {
  it("copied when the clipboard accepts it", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    expect(await copyLink(URL_TEXT, { writeText })).toBe("copied");
    expect(writeText).toHaveBeenCalledWith(URL_TEXT);
  });
  it("blocked when the clipboard rejects", async () => {
    const writeText = vi.fn().mockRejectedValue(new Error("denied"));
    expect(await copyLink(URL_TEXT, { writeText })).toBe("blocked");
  });
  it("blocked without a clipboard", async () => {
    expect(await copyLink(URL_TEXT, undefined)).toBe("blocked");
  });
});

describe("shareLink", () => {
  it("shared, without touching the clipboard", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn();
    expect(
      await shareLink(URL_TEXT, "Boutique", {
        share,
        clipboard: { writeText },
      }),
    ).toBe("shared");
    expect(share).toHaveBeenCalledWith({ title: "Boutique", url: URL_TEXT });
    expect(writeText).not.toHaveBeenCalled();
  });
  it("cancelled on AbortError, without touching the clipboard", async () => {
    const share = vi
      .fn()
      .mockRejectedValue(new DOMException("x", "AbortError"));
    const writeText = vi.fn();
    expect(
      await shareLink(URL_TEXT, "B", { share, clipboard: { writeText } }),
    ).toBe("cancelled");
    expect(writeText).not.toHaveBeenCalled();
  });
  it("copies when sharing fails for another reason", async () => {
    const share = vi.fn().mockRejectedValue(new Error("nope"));
    const writeText = vi.fn().mockResolvedValue(undefined);
    expect(
      await shareLink(URL_TEXT, "B", { share, clipboard: { writeText } }),
    ).toBe("copied");
  });
  it("copies when there is no share", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    expect(await shareLink(URL_TEXT, "B", { clipboard: { writeText } })).toBe(
      "copied",
    );
  });
});

describe("texts and names", () => {
  it("qrFileName", () => {
    expect(qrFileName("boutique-aurora")).toBe("qr-boutique-aurora.png");
  });
  it("shareStatusText", () => {
    expect(shareStatusText("copied")).toBe("Enlace copiado.");
    expect(shareStatusText("blocked")).toBe(
      "Tu navegador no dejó copiar. El enlace quedó seleccionado: cópialo a mano.",
    );
    expect(shareStatusText("shared")).toBe("");
    expect(shareStatusText("cancelled")).toBe("");
  });
});
