import { describe, expect, it } from "vitest";
import {
  SELL_PATH_VERTICAL_IDS,
  isSellPathVertical,
  orderSellPathVerticals,
} from "./sell-path-templates";

describe("sell-path templates allowlist", () => {
  it("lists the three Ola 1 catalog+order verticals in order", () => {
    expect([...SELL_PATH_VERTICAL_IDS]).toEqual([
      "tienda_online",
      "panaderia",
      "cosmetica",
    ]);
  });

  it("accepts only those ids", () => {
    expect(isSellPathVertical("tienda_online")).toBe(true);
    expect(isSellPathVertical("panaderia")).toBe(true);
    expect(isSellPathVertical("cosmetica")).toBe(true);
    expect(isSellPathVertical("peluqueria")).toBe(false);
    expect(isSellPathVertical("dark_kitchen")).toBe(false);
    expect(isSellPathVertical("")).toBe(false);
  });

  it("orders matching catalog rows and skips missing ids", () => {
    const catalog = [
      { id: "cosmetica", label: "Cosmética / belleza de producto" },
      { id: "peluqueria", label: "Peluquería" },
      { id: "tienda_online", label: "Tienda de productos" },
      { id: "panaderia", label: "Panadería / pastelería" },
    ];
    expect(orderSellPathVerticals(catalog).map((v) => v.id)).toEqual([
      "tienda_online",
      "panaderia",
      "cosmetica",
    ]);
    expect(
      orderSellPathVerticals([{ id: "panaderia" }, { id: "cafe" }]).map(
        (v) => v.id,
      ),
    ).toEqual(["panaderia"]);
  });
});
