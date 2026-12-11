import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import catalog from "../data/preview-catalog.json";
import {
  CHECKOUT_SUBMIT_ID,
  COOKIE_BANNER_ID,
  removeCookieBanner,
  PREVIEW_SUBMIT_MESSAGE,
  cartIsEmpty,
  sampleCart,
  withPreviewQuery,
} from "./store-preview-client";

describe("withPreviewQuery: los enlaces internos llevan la elección", () => {
  it("añade la elección a una ruta interna", () => {
    expect(withPreviewQuery("/catalogo/", "?paleta=salvia")).toBe(
      "/catalogo/?paleta=salvia",
    );
  });

  it("respeta el resto de la dirección y no repite claves", () => {
    expect(
      withPreviewQuery("/catalogo/?cat=Vestidos#top", "?acento=azul"),
    ).toBe("/catalogo/?cat=Vestidos&acento=azul#top");
    expect(withPreviewQuery("/?paleta=lavanda", "?paleta=salvia")).toBe(
      "/?paleta=salvia",
    );
  });

  it.each([
    "https://wa.me/123",
    "//otro.example/x",
    "#contenido",
    "mailto:hola@example.com",
    "tel:+34600000000",
  ])("no toca %j", (href) => {
    expect(withPreviewQuery(href, "?paleta=salvia")).toBe(href);
  });

  it("sin elección deja el enlace igual", () => {
    expect(withPreviewQuery("/catalogo/", "")).toBe("/catalogo/");
  });
});

describe("sampleCart: el pedido de ejemplo", () => {
  it("tiene 2 líneas con productos del catálogo de ejemplo", () => {
    const cart = sampleCart();
    expect(cart).toHaveLength(2);
    const skus = new Set(catalog.products.map((p) => p.sku));
    for (const line of cart) {
      expect(skus.has(line.sku)).toBe(true);
      expect(line.qty).toBeGreaterThanOrEqual(1);
      const product = catalog.products.find((p) => p.sku === line.sku);
      expect(product?.opciones).toContain(line.options?.opcion);
    }
  });
});

describe("cartIsEmpty", () => {
  it.each([null, "", "[]", "no es json", "{}"])(
    "%j cuenta como vacío",
    (raw) => {
      expect(cartIsEmpty(raw)).toBe(true);
    },
  );

  it("un carrito con líneas no está vacío", () => {
    expect(cartIsEmpty(JSON.stringify(sampleCart()))).toBe(false);
  });
});

it("el aviso de pedido dice que no se envía", () => {
  expect(PREVIEW_SUBMIT_MESSAGE).toBe(
    "Esto es una vista previa: el pedido no se envía.",
  );
});

describe("el bloqueo del envío apunta al botón real", () => {
  const read = (rel: string) =>
    readFileSync(new URL(rel, import.meta.url), "utf8");

  it("«Enviar pedido» tiene ese id y es el que envía en checkout-page.ts", () => {
    expect(read("../components/CheckoutSubmit.astro")).toContain(
      `id="${CHECKOUT_SUBMIT_ID}"`,
    );
    const page = read("./checkout-page.ts");
    expect(page).toMatch(
      new RegExp(
        `const submitEl = document\\.getElementById\\(\\s*"${CHECKOUT_SUBMIT_ID}",?\\s*\\)`,
      ),
    );
    expect(page).toContain('submitEl?.addEventListener("click"');
  });
});

describe("aviso de cookies en la vista previa", () => {
  it("se quita el aviso y no se guarda ninguna elección", () => {
    let removed = 0;
    let asked = "";
    removeCookieBanner({
      getElementById: (id: string) => {
        asked = id;
        return { remove: () => removed++ } as unknown as HTMLElement;
      },
    });
    expect(asked).toBe(COOKIE_BANNER_ID);
    expect(removed).toBe(1);
  });

  it("no falla si el aviso no está", () => {
    expect(() =>
      removeCookieBanner({ getElementById: () => null }),
    ).not.toThrow();
  });

  it("el id coincide con el del componente", () => {
    const html = readFileSync(
      new URL("../components/CookieBanner.astro", import.meta.url),
      "utf8",
    );
    expect(html).toContain(`id="${COOKIE_BANNER_ID}"`);
  });
});
