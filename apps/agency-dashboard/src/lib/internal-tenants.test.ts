import { describe, expect, it } from "vitest";
import { isInternalTenant } from "./internal-tenants";

describe("isInternalTenant: negocios que no son clientes", () => {
  it.each([
    "demo-reposteria",
    "demo-ropa",
    "demo-peluqueria",
    "prueba-a",
    "prueba-b",
  ])("%s se considera interno", (slug) => {
    expect(isInternalTenant(slug)).toBe(true);
  });

  it.each([
    "horno-del-barrio",
    "boutique-aurora",
    "prueba-cliente-1",
    "demostracion",
    "a-demo-x",
  ])("%s es un negocio normal", (slug) => {
    expect(isInternalTenant(slug)).toBe(false);
  });
});
