import { describe, expect, it } from "vitest";
import {
  domainButtonLabel,
  domainDoneText,
  domainErrorText,
  isMimbriUrl,
  suggestLabel,
} from "./domain-panel";

describe("suggestLabel", () => {
  it("toma el nombre de una dirección pages.dev", () => {
    expect(suggestLabel("https://horno-del-barrio.pages.dev")).toBe(
      "horno-del-barrio",
    );
  });
  it("toma la etiqueta de una dirección mimbri.com", () => {
    expect(suggestLabel("https://horno.mimbri.com")).toBe("horno");
  });
  it("usa el nombre del negocio sin tildes ni espacios", () => {
    expect(suggestLabel(null, "Horno del Barrio")).toBe("horno-del-barrio");
    expect(suggestLabel(null, "  Café Ñandú & Cía  ")).toBe("cafe-nandu-cia");
  });
  it("corta a 58 y no deja guiones en los bordes", () => {
    const out = suggestLabel(null, "a".repeat(80));
    expect(out).toHaveLength(58);
    expect(suggestLabel(null, "-- x --")).toBe("x");
  });
  it("sin nada devuelve vacío", () => {
    expect(suggestLabel(null)).toBe("");
  });
});

describe("textos", () => {
  it("errores claros", () => {
    expect(domainErrorText("domain_taken")).toBe(
      "Esa dirección ya la usa otro negocio. Prueba otra.",
    );
    expect(domainErrorText("reserved_domain_label")).toBe(
      "Esa dirección está reservada. Prueba otra.",
    );
    expect(domainErrorText("invalid_domain_label")).toBe(
      "Usa solo letras, números y guiones (de 2 a 58).",
    );
  });
  it("error desconocido devuelve null", () => {
    expect(domainErrorText("otra_cosa")).toBeNull();
  });
  it("listo", () => {
    expect(domainDoneText("https://horno.mimbri.com")).toBe(
      "Listo. La tienda se está publicando en https://horno.mimbri.com (tarda unos minutos).",
    );
  });
  it("dirección guardada pero publicar bloqueado", () => {
    expect(
      domainDoneText(
        "https://horno.mimbri.com",
        "publish_blocked_catalog_empty",
      ),
    ).toBe(
      "Dirección guardada: https://horno.mimbri.com. Aún no se publicó: Añade al menos un producto activo.",
    );
  });
  it("bloqueo con código desconocido no inventa motivo", () => {
    expect(domainDoneText("https://horno.mimbri.com", "raro")).toBe(
      "Dirección guardada: https://horno.mimbri.com. Aún no se publicó (raro). Pulsa Publicar tienda cuando esté listo.",
    );
  });
});

describe("botón", () => {
  it("detecta mimbri.com", () => {
    expect(isMimbriUrl("https://horno.mimbri.com")).toBe(true);
    expect(isMimbriUrl("https://horno.pages.dev")).toBe(false);
    expect(isMimbriUrl(null)).toBe(false);
  });
  it("etiqueta del botón", () => {
    expect(domainButtonLabel("https://horno.mimbri.com")).toBe(
      "Cambiar dirección",
    );
    expect(domainButtonLabel("https://horno.pages.dev")).toBe(
      "Poner dirección",
    );
    expect(domainButtonLabel(null)).toBe("Poner dirección");
  });
});
