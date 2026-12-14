import { describe, expect, it } from "vitest";
import { dishVerdict } from "@local-saas-engine/core/kitchen-verdict";
import {
  dishRows,
  lowMarginText,
  sortDishRows,
  verdictLine,
} from "./platos-view";
import type { Dish, Verdicts } from "./platos-data";
import type { Ingredient } from "./ingredientes-data";

const ing = (
  id: string,
  priceMinor: number | null,
  yieldPct = 100,
): Ingredient => ({
  id,
  name: id === "h" ? "Huevos" : id,
  unit: "kg",
  priceMinor,
  yieldPct,
  buyAt: null,
});
const ingredients = [ing("c", 1000), ing("t", 200), ing("h", null)];
const dish = (id: string, sale: number, ingredientId: string, q = 1): Dish => ({
  id,
  name: id,
  salePriceMinor: sale,
  items: [{ ingredientId, quantity: q }],
  showOnWeb: true,
});
const dishes = [
  dish("Tortilla", 1000, "t"), // cuesta 200 → verde
  dish("Hamburguesa", 330, "c"), // cuesta 1000 → rojo
  dish("Ensalada", 1000, "t", 4.5), // cuesta 900 → amarillo ajustado
  dish("Revuelto", 800, "h"), // falta precio
];
const verdicts: Verdicts = {
  fixedCostsMinor: 0,
  dishesPerMonth: null,
  askEstimate: false,
  dishes: dishes.slice(0, 3).map((d) => ({
    id: d.id,
    name: d.name,
    salePriceMinor: d.salePriceMinor,
    verdict: dishVerdict(
      d.salePriceMinor,
      d.id === "Hamburguesa" ? 1000 : d.id === "Ensalada" ? 900 : 200,
      0,
    ),
  })),
};

describe("dishRows", () => {
  const rows = dishRows(dishes, verdicts, ingredients);
  it("orden: rojo, amarillo, verde; los sin precio delante de su color", () => {
    expect(rows.map((r) => r.id)).toEqual([
      "Hamburguesa",
      "Revuelto",
      "Ensalada",
      "Tortilla",
    ]);
  });
  it("calcula coste, ganancia y porcentaje", () => {
    const burger = rows[0]!;
    expect(burger).toMatchObject({
      light: "rojo",
      costMinor: 1000,
      saleMinor: 330,
      profitMinor: -670,
    });
    expect(burger.percent).toBe(-203);
    expect(rows[3]).toMatchObject({
      costMinor: 200,
      profitMinor: 800,
      percent: 80,
    });
  });
  it("falta un precio: sin números y con aviso", () => {
    expect(rows[1]).toMatchObject({
      costMinor: null,
      profitMinor: null,
      percent: null,
      note: "Falta el precio de Huevos",
    });
  });
  it("sin veredicto del servidor se calcula en el momento", () => {
    const only = dishRows([dish("Nuevo", 500, "t")], null, ingredients);
    expect(only[0]).toMatchObject({ light: "verde", costMinor: 200 });
  });
});

describe("sortDishRows", () => {
  const rows = dishRows(dishes, verdicts, ingredients);
  it("por nombre, de la A a la Z y al revés", () => {
    expect(sortDishRows(rows, "name", 1).map((r) => r.id)).toEqual([
      "Ensalada",
      "Hamburguesa",
      "Revuelto",
      "Tortilla",
    ]);
    expect(sortDishRows(rows, "name", -1)[0]!.id).toBe("Tortilla");
  });
  it("por ganancia: menos primero; sin cálculo delante", () => {
    expect(sortDishRows(rows, "profit", 1).map((r) => r.id)).toEqual([
      "Revuelto",
      "Hamburguesa",
      "Ensalada",
      "Tortilla",
    ]);
  });
  it("por porcentaje", () => {
    expect(sortDishRows(rows, "percent", -1)[0]!.id).toBe("Tortilla");
  });
  it("no cambia la lista original", () => {
    sortDishRows(rows, "name", 1);
    expect(rows[0]!.id).toBe("Hamburguesa");
  });
});

describe("lowMarginText", () => {
  const rows = dishRows(dishes, verdicts, ingredients);
  it("cuenta rojo y amarillo", () => {
    expect(lowMarginText(rows)).toBe("3 platos dejan poca ganancia");
    expect(lowMarginText(rows.slice(0, 1))).toBe("1 plato deja poca ganancia");
    expect(lowMarginText(rows.slice(3))).toBeNull();
  });
});

describe("verdictLine", () => {
  it("verde", () => {
    expect(verdictLine(dishVerdict(1200, 500, 30), "USD")).toEqual({
      icon: "🟢",
      text: "Te deja USD 6.70 por plato",
      hint: null,
    });
  });
  it("amarillo: ajustado, con precio sugerido", () => {
    expect(verdictLine(dishVerdict(1000, 800, 100), "USD")).toEqual({
      icon: "🟡",
      text: "Te deja USD 1.00 por plato",
      hint: "Ajustado: súbelo a USD 13.00",
    });
  });
  it("rojo: pierde dinero", () => {
    expect(verdictLine(dishVerdict(800, 600, 280), "USD")).toEqual({
      icon: "🔴",
      text: "Pierdes USD 0.80 por plato",
      hint: "Súbelo a USD 13.00",
    });
  });
  it("sin precio ni coste: pide ponerle precio", () => {
    expect(verdictLine(dishVerdict(0, 0, 0), "USD").hint).toBe("Ponle precio");
  });
  it("falta un precio: lo dice", () => {
    expect(verdictLine(dishVerdict(800, 200, 0, "Huevos"), "USD").hint).toBe(
      "Falta el precio de Huevos",
    );
  });
});
