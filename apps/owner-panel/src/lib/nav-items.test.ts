import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NAV_GROUPS, visibleItems } from "./nav-items";

const pageFile = (href: string): URL =>
  new URL(
    `../pages/${href === "/" ? "index" : href.slice(1)}.astro`,
    import.meta.url,
  );

describe("menú del panel", () => {
  const items = NAV_GROUPS.flatMap((g) => g.items);

  it("agrupa en «Gestión», el menú plano del restaurante y «Mi negocio», en ese orden", () => {
    expect(NAV_GROUPS.map((g) => g.title)).toEqual([
      "Gestión",
      "Mi restaurante",
      "Mi negocio",
    ]);
  });

  it("restaurante ve una sola lista en orden", () => {
    expect(visibleItems("restaurante").map((i) => i.label)).toEqual([
      "Hoy",
      "Vender",
      "Reservas",
      "Platos",
      "Ingredientes",
      "Gastos",
      "Resumen",
      "Pedidos",
      "Mi tienda",
      "Ajustes",
    ]);
  });

  it("otra tienda ve el menú de siempre", () => {
    const expected = [
      "Inicio",
      "Pedidos",
      "Catálogo",
      "Ventas",
      "Mi tienda",
      "Publicar",
      "Ajustes",
    ];
    expect(visibleItems(null).map((i) => i.label)).toEqual(expected);
    expect(visibleItems("tienda").map((i) => i.label)).toEqual(expected);
  });

  it("en cada menú visible ninguna clave se repite", () => {
    for (const vertical of ["restaurante", null]) {
      const keys = visibleItems(vertical).map((i) => i.key);
      expect(new Set(keys).size, String(vertical)).toBe(keys.length);
    }
  });

  it("Gestión lleva Inicio, Pedidos, Catálogo y Ventas, en ese orden", () => {
    expect(NAV_GROUPS[0]!.items.map((i) => i.label)).toEqual([
      "Inicio",
      "Pedidos",
      "Catálogo",
      "Ventas",
    ]);
  });

  it("el menú del restaurante es de ese rubro y esconde Gestión y Mi negocio para él", () => {
    expect(NAV_GROUPS[1]!.onlyVertical).toBe("restaurante");
    expect(NAV_GROUPS[0]!.hideForVertical).toBe("restaurante");
    expect(NAV_GROUPS[2]!.hideForVertical).toBe("restaurante");
    expect(NAV_GROUPS[1]!.items.map((i) => i.href)).toEqual([
      "/hoy",
      "/vender",
      "/reservas",
      "/platos",
      "/ingredientes",
      "/gastos",
      "/resumen",
      "/pedidos",
      "/mi-tienda",
      "/ajustes",
    ]);
  });

  it("Gestión y Mi negocio no son de un solo rubro", () => {
    expect(NAV_GROUPS[0]!.onlyVertical).toBeUndefined();
    expect(NAV_GROUPS[2]!.onlyVertical).toBeUndefined();
  });

  it("Mi negocio lleva Mi tienda, Publicar y Ajustes, en ese orden", () => {
    expect(NAV_GROUPS[2]!.items.map((i) => i.label)).toEqual([
      "Mi tienda",
      "Publicar",
      "Ajustes",
    ]);
  });

  it("cada destino tiene su página", () => {
    for (const item of items) {
      expect(existsSync(pageFile(item.href)), item.href).toBe(true);
    }
  });

  it("todo enlace lleva icono", () => {
    for (const item of items) expect(item.icon).toContain("<");
  });

  it("el menú pinta data-hide-vertical y el marco lo aplica según el rubro", () => {
    const read = (p: string) =>
      readFileSync(new URL(p, import.meta.url), "utf8");
    expect(read("../components/NavMenu.astro")).toContain("data-hide-vertical");
    expect(read("./shell.ts")).toContain("[data-hide-vertical]");
  });
});
