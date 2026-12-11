import { describe, expect, it } from "vitest";
import { serviceDomainFor } from "./service-domain.mjs";

describe("serviceDomainFor", () => {
  it("el panel vive en panel.mimbri.com", () => {
    expect(serviceDomainFor("panel-negocios")).toEqual({
      project: "panel-negocios",
      domains: ["panel.mimbri.com"],
    });
  });

  it("la web de la agencia vive en www y en el dominio raíz", () => {
    expect(serviceDomainFor("mimbri-web").domains).toEqual([
      "www.mimbri.com",
      "mimbri.com",
    ]);
  });

  it("rechaza cualquier otro proyecto (por ejemplo, una tienda)", () => {
    expect(() => serviceDomainFor("boutique-aurora")).toThrow(
      "Proyecto sin dominio de servicio",
    );
  });

  it("no confunde propiedades heredadas con proyectos", () => {
    expect(() => serviceDomainFor("constructor")).toThrow(
      "Proyecto sin dominio de servicio",
    );
  });
});
