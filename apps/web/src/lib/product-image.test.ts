import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  SAMPLE_PHOTOS,
  isPlaceholderImage,
  resolveProductImage,
  galleryImages,
} from "./product-image.js";

const PUBLIC_DIR = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../public",
);

describe("isPlaceholderImage", () => {
  it("reconoce el dibujo de muestra del Sheet y la imagen vacía", () => {
    expect(
      isPlaceholderImage(
        "https://horno-del-barrio.pages.dev/images/demo-bread.svg",
      ),
    ).toBe(true);
    expect(isPlaceholderImage("/images/demo-coffee.svg")).toBe(true);
    expect(isPlaceholderImage("")).toBe(true);
    expect(isPlaceholderImage(undefined)).toBe(true);
    expect(isPlaceholderImage("   ")).toBe(true);
  });

  it("no toca una foto real del negocio", () => {
    expect(isPlaceholderImage("https://cdn.negocio.com/fotos/pan.jpg")).toBe(
      false,
    );
  });
});

describe("resolveProductImage", () => {
  it("usa la foto de muestra cuando el Sheet trae el dibujo de muestra", () => {
    expect(
      resolveProductImage({
        sku: "PAN-01",
        imagenSrc: "https://horno-del-barrio.pages.dev/images/demo-bread.svg",
      }),
    ).toBe("/images/muestra/pan-01.webp");
  });

  it("respeta la foto que el negocio puso en el Sheet", () => {
    const real = "https://cdn.negocio.com/fotos/pan.jpg";
    expect(resolveProductImage({ sku: "PAN-01", imagenSrc: real })).toBe(real);
  });

  it("sin foto de muestra para ese SKU, deja la imagen como viene", () => {
    const svg = "https://x.pages.dev/images/demo-bread.svg";
    expect(resolveProductImage({ sku: "XYZ-99", imagenSrc: svg })).toBe(svg);
  });

  it("el SKU se compara sin importar mayúsculas ni espacios", () => {
    expect(
      resolveProductImage({
        sku: " pan-02 ",
        imagenSrc: "/images/demo-baguette.svg",
      }),
    ).toBe("/images/muestra/pan-02.webp");
  });
});

describe("fotos de muestra", () => {
  const credits = JSON.parse(
    readFileSync(resolve(PUBLIC_DIR, "images/muestra/creditos.json"), "utf8"),
  ) as { fotos: { archivo: string; autor: string; origen: string }[] };
  const credited = new Set(credits.fotos.map((f) => f.archivo));

  for (const [sku, path] of Object.entries(SAMPLE_PHOTOS)) {
    it(`${sku}: el archivo existe y tiene crédito`, () => {
      expect(existsSync(resolve(PUBLIC_DIR, path.slice(1)))).toBe(true);
      expect(credited.has(path.split("/").pop() as string)).toBe(true);
    });
  }

  it("cada crédito trae autor y enlace de origen", () => {
    for (const foto of credits.fotos) {
      expect(foto.autor.length).toBeGreaterThan(0);
      expect(foto.origen).toMatch(/^https:\/\//);
    }
  });
});

describe("galleryImages", () => {
  const A = "https://x.test/a.jpg";
  const B = "https://x.test/b.jpg";
  const C = "https://x.test/c.jpg";

  it("con una sola foto da una lista de largo 1", () => {
    expect(galleryImages({ sku: "X", imagenSrc: A, imagenes: [A] })).toEqual([
      A,
    ]);
  });

  it("sin imagenes (productos del Sheet) usa la imagen que se pinta hoy", () => {
    expect(galleryImages({ sku: "X", imagenSrc: A })).toEqual([A]);
    expect(galleryImages({ sku: "X", imagenSrc: A, imagenes: [] })).toEqual([
      A,
    ]);
    expect(
      galleryImages({ sku: "PAN-01", imagenSrc: "/images/demo-bread.svg" }),
    ).toEqual(["/images/muestra/pan-01.webp"]);
  });

  it("con 3 fotos las da en orden, la portada primero", () => {
    expect(
      galleryImages({ sku: "X", imagenSrc: A, imagenes: [A, B, C] }),
    ).toEqual([A, B, C]);
  });

  it("descarta lo que no es https y las repetidas", () => {
    expect(
      galleryImages({ sku: "X", imagenSrc: A, imagenes: [A, "/x.svg", B, A] }),
    ).toEqual([A, B]);
  });
});
