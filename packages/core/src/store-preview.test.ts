import { describe, expect, it } from "vitest";
import { isPlatformProject } from "./platform-projects.js";
import {
  PREVIEW_PATHS,
  STORE_PREVIEW_ORIGIN,
  parsePreviewParams,
  previewQuery,
  previewUrl,
} from "./store-preview.js";

describe("parsePreviewParams", () => {
  it("lee los tres ids conocidos, con o sin ?", () => {
    const want = {
      palette_id: "salvia",
      font_pair_id: "moderna",
      accent_override: "azul",
    };
    expect(
      parsePreviewParams("?paleta=salvia&letras=moderna&acento=azul"),
    ).toEqual(want);
    expect(
      parsePreviewParams("paleta=salvia&letras=moderna&acento=azul"),
    ).toEqual(want);
  });

  it("rechaza lo desconocido, mayúsculas y espacios", () => {
    expect(
      parsePreviewParams("?paleta=</style>&acento=red;x:y&letras=MODERNA"),
    ).toEqual({});
    expect(parsePreviewParams("?paleta=salvia%20")).toEqual({});
  });

  it("toma el primer valor de cada clave", () => {
    expect(parsePreviewParams("?paleta=nada&paleta=salvia")).toEqual({});
    expect(parsePreviewParams("?paleta=salvia&paleta=lavanda")).toEqual({
      palette_id: "salvia",
    });
  });
});

describe("previewQuery y previewUrl", () => {
  it("vacío si no hay nada", () => {
    expect(previewQuery({})).toBe("");
  });

  it("orden paleta, letras, acento y sin claves vacías", () => {
    expect(
      previewQuery({
        accent_override: "azul",
        font_pair_id: "moderna",
        palette_id: "salvia",
      }),
    ).toBe("?paleta=salvia&letras=moderna&acento=azul");
    expect(previewQuery({ palette_id: "salvia", font_pair_id: null })).toBe(
      "?paleta=salvia",
    );
  });

  it("une origen, ruta y query", () => {
    expect(STORE_PREVIEW_ORIGIN).toBe("https://vista-previa-tiendas.pages.dev");
    expect(PREVIEW_PATHS).toEqual({
      inicio: "/",
      catalogo: "/catalogo/",
      pedido: "/checkout/",
    });
    expect(previewUrl("pedido", { palette_id: "salvia" })).toBe(
      "https://vista-previa-tiendas.pages.dev/checkout/?paleta=salvia",
    );
    expect(previewUrl("inicio", {})).toBe(
      "https://vista-previa-tiendas.pages.dev/",
    );
  });
});

describe("proyecto de plataforma", () => {
  it("vista-previa-tiendas no puede ser una tienda", () => {
    expect(isPlatformProject("vista-previa-tiendas")).toBe(true);
  });
});
