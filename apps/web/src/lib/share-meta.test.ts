import { describe, expect, it } from "vitest";
import { absoluteUrl, shareMeta, siteOrigin } from "./share-meta";

describe("siteOrigin", () => {
  it("deja solo el origen https", () => {
    expect(siteOrigin("https://boutique.pages.dev/")).toBe(
      "https://boutique.pages.dev",
    );
    expect(siteOrigin("https://a.pages.dev/x?y=1")).toBe("https://a.pages.dev");
  });
  it("rechaza lo que no es https válido", () => {
    for (const raw of ["http://a.pages.dev", "", undefined, "no es url"]) {
      expect(siteOrigin(raw)).toBeNull();
    }
  });
});

describe("absoluteUrl", () => {
  const origin = "https://a.pages.dev";
  it("une el origen a una ruta", () => {
    expect(absoluteUrl(origin, "/images/x.webp")).toBe(
      "https://a.pages.dev/images/x.webp",
    );
  });
  it("deja una dirección https tal cual", () => {
    expect(absoluteUrl(origin, "https://cdn.x/foto.jpg")).toBe(
      "https://cdn.x/foto.jpg",
    );
    expect(absoluteUrl(null, "https://cdn.x/foto.jpg")).toBe(
      "https://cdn.x/foto.jpg",
    );
  });
  it("sin origen, una ruta relativa no sirve", () => {
    expect(absoluteUrl(null, "/images/x.webp")).toBeNull();
  });
  it("rechaza esquemas raros y rutas con //", () => {
    expect(absoluteUrl(origin, "javascript:alert(1)")).toBeNull();
    expect(absoluteUrl(origin, "//evil.com/x.jpg")).toBeNull();
  });
});

describe("shareMeta", () => {
  const base = {
    siteUrl: "https://a.pages.dev",
    pathname: "/catalogo",
    title: "Catálogo · Boutique",
    description: "Ropa bonita",
  };
  it("usa la primera foto real y deja la dirección absoluta", () => {
    const m = shareMeta({
      ...base,
      products: [
        { sku: "A", imagenSrc: "/demo-bread.svg" },
        { sku: "B", imagenSrc: "https://cdn.x/b.jpg" },
      ],
    });
    expect(m.image).toBe("https://cdn.x/b.jpg");
    expect(m.url).toBe("https://a.pages.dev/catalogo");
    expect(m.card).toBe("summary_large_image");
  });
  it("una tienda en su dominio mimbri.com también da dirección absoluta", () => {
    expect(siteOrigin("https://boutique-aurora.mimbri.com/")).toBe(
      "https://boutique-aurora.mimbri.com",
    );
    const m = shareMeta({
      ...base,
      siteUrl: "https://boutique-aurora.mimbri.com",
      products: [{ sku: "A", imagenSrc: "/images/a.webp" }],
    });
    expect(m.url).toBe("https://boutique-aurora.mimbri.com/catalogo");
    expect(m.image).toBe("https://boutique-aurora.mimbri.com/images/a.webp");
  });
  it("sin dirección pública no hay imagen relativa ni url", () => {
    const m = shareMeta({
      ...base,
      siteUrl: undefined,
      products: [{ sku: "B", imagenSrc: "/images/b.webp" }],
    });
    expect(m).toMatchObject({ image: null, url: null, card: "summary" });
  });
  it("sin fotos reales no hay imagen", () => {
    expect(
      shareMeta({
        ...base,
        products: [{ sku: "ZZZ", imagenSrc: "/demo-bread.svg" }],
      }),
    ).toMatchObject({ image: null, card: "summary" });
    expect(shareMeta({ ...base, products: [] }).image).toBeNull();
  });
});
