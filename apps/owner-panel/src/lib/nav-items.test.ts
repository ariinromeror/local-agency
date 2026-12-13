import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { NAV_GROUPS } from "./nav-items";

const pageFile = (href: string): URL =>
  new URL(
    `../pages/${href === "/" ? "index" : href.slice(1)}.astro`,
    import.meta.url,
  );

describe("menú del panel", () => {
  const items = NAV_GROUPS.flatMap((g) => g.items);

  it("agrupa en «Gestión», «Mi cocina» y «Mi negocio», en ese orden", () => {
    expect(NAV_GROUPS.map((g) => g.title)).toEqual([
      "Gestión",
      "Mi cocina",
      "Mi negocio",
    ]);
  });

  it("Gestión lleva Inicio, Pedidos, Catálogo y Ventas, en ese orden", () => {
    expect(NAV_GROUPS[0]!.items.map((i) => i.label)).toEqual([
      "Inicio",
      "Pedidos",
      "Catálogo",
      "Ventas",
    ]);
  });

  it("Mi cocina lleva Vender, Platos, Compras, Reservas, Gastos y Resumen y es solo del rubro restaurante", () => {
    expect(NAV_GROUPS[1]!.onlyVertical).toBe("restaurante");
    expect(NAV_GROUPS[1]!.items.map((i) => i.href)).toEqual([
      "/vender",
      "/platos",
      "/compras",
      "/reservas",
      "/gastos",
      "/resumen",
    ]);
    expect(NAV_GROUPS[1]!.items.map((i) => i.key)).toContain("reservas");
  });

  it("los demás grupos son de todos los rubros", () => {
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

  it("cada destino tiene su página y ninguna clave se repite", () => {
    for (const item of items) {
      expect(existsSync(pageFile(item.href)), item.href).toBe(true);
    }
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
  });

  it("todo enlace lleva icono", () => {
    for (const item of items) expect(item.icon).toContain("<");
  });
});
