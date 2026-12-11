import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  initPhonePreview,
  phonePreviewHtml,
  previewSrc,
} from "./phone-preview";

const NONE = { palette_id: "", font_pair_id: "", accent_override: "" };

describe("previewSrc", () => {
  it("arma la dirección con los ids elegidos", () => {
    expect(
      previewSrc("catalogo", {
        palette_id: "salvia",
        font_pair_id: "elegante",
        accent_override: "",
      }),
    ).toBe(
      "https://vista-previa-tiendas.pages.dev/catalogo/?paleta=salvia&letras=elegante",
    );
  });

  it("sin elección no pone claves", () => {
    expect(previewSrc("inicio", NONE)).toBe(
      "https://vista-previa-tiendas.pages.dev/",
    );
  });
});

describe("phonePreviewHtml", () => {
  const html = phonePreviewHtml("x");
  it("tiene las 3 pestañas", () => {
    for (const t of ["Inicio", "Catálogo", "Pedido"]) expect(html).toContain(t);
    expect(html).toContain("aria-pressed");
  });
  it("el iframe va con sandbox mínimo y título", () => {
    expect(html).toContain('sandbox="allow-scripts allow-same-origin"');
    expect(html).toContain('title="Vista previa de la tienda"');
    expect(html).not.toContain("allow-top-navigation");
    expect(html).not.toContain("allow-forms");
    expect(html).not.toContain("allow-popups");
  });
  it("avisa que son productos de ejemplo", () => {
    expect(html).toContain(
      "Productos de ejemplo. Guarda y publica para ver la tienda real.",
    );
  });
});

describe("initPhonePreview", () => {
  function setup(themeId: string) {
    const listeners: Record<string, () => void> = {};
    const iframe = { src: "" };
    const tabs = ["inicio", "catalogo", "pedido"].map((s) => ({
      dataset: { screen: s },
      attrs: {} as Record<string, string>,
      setAttribute(k: string, v: string) {
        this.attrs[k] = v;
      },
      addEventListener(_: string, fn: () => void) {
        listeners[`tab-${s}`] = fn;
      },
    }));
    const wrap = { hidden: false };
    const root = {
      addEventListener: (e: string, fn: () => void) => {
        listeners[e] = fn;
      },
      querySelector: (sel: string) => {
        if (sel.includes("iframe")) return iframe;
        if (sel.includes("-phone")) return wrap;
        if (sel.includes("-font")) return { value: "elegante" };
        if (sel.includes("-accent")) return { value: "" };
        if (sel.includes(":checked")) return { value: "salvia" };
        return null;
      },
      querySelectorAll: () => tabs,
    } as unknown as HTMLElement;
    initPhonePreview(root, "x", () => themeId);
    return { listeners, iframe, wrap };
  }

  it("carga y cambia el iframe al instante", () => {
    const { listeners, iframe } = setup("soft-beauty");
    expect(iframe.src).toContain("/?paleta=salvia&letras=elegante");
    listeners["tab-catalogo"]!();
    expect(iframe.src).toContain("/catalogo/?paleta=salvia");
  });

  it("se oculta si el tema no admite paletas", () => {
    const { listeners, iframe, wrap } = setup("apple-light");
    listeners["change"]!();
    expect(wrap.hidden).toBe(true);
    expect(iframe.src).toBe("");
  });
});

describe("_headers del CRM", () => {
  it("deja enmarcar la vista previa y nada más", () => {
    const text = readFileSync(
      fileURLToPath(new URL("../../public/_headers", import.meta.url)),
      "utf8",
    );
    expect(text).toContain("frame-src https://vista-previa-tiendas.pages.dev");
    expect(text).toContain("frame-ancestors 'none'");
  });
});
