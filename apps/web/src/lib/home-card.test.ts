import { describe, expect, it } from "vitest";
import { homeCardCopy } from "./home-card";

const NBSP = "\u00a0";
const base = {
  name: "Boutique Aurora",
  tagline: "Ropa linda para cada día, hecha aquí.",
  addressLine: "Av. Sol 12, Quito",
};

describe("homeCardCopy", () => {
  it("el titular es la primera frase del lema, sin palabra sola abajo", () => {
    expect(homeCardCopy(base).title).toBe(`Ropa linda para cada${NBSP}día.`);
  });

  it("sin lema útil el titular no repite el nombre", () => {
    const fallback = `Lo nuevo ya está en la${NBSP}tienda.`;
    expect(homeCardCopy({ ...base, tagline: "" }).title).toBe(fallback);
    expect(homeCardCopy({ ...base, tagline: "a".repeat(61) }).title).toBe(
      fallback,
    );
  });

  it("el subtítulo es la ciudad (lo que va tras la primera coma)", () => {
    expect(homeCardCopy(base).subtitle).toBe("Quito");
    expect(homeCardCopy({ ...base, addressLine: "Av. Sol 12" }).subtitle).toBe(
      "",
    );
    expect(homeCardCopy({ ...base, addressLine: "" }).subtitle).toBe("");
  });

  it("la etiqueta dice si hoy está abierto o cerrado", () => {
    expect(homeCardCopy(base).label).toBe("Abierto hoy");
    expect(homeCardCopy({ ...base, closedToday: true }).label).toBe(
      "Cerrado hoy",
    );
  });
});
