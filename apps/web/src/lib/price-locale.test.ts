import { describe, expect, it } from "vitest";
import { formatPrice } from "../data/store-catalog.js";
import { formatMoney } from "./checkout-client.js";

describe("formato de precio", () => {
  it("el catálogo escribe el dólar como $4,50", () => {
    expect(formatPrice(4.5)).toBe("$4,50");
  });

  it("el carrito y el checkout usan el mismo formato", () => {
    expect(formatMoney(21.8)).toBe("$21,80");
    expect(formatMoney(21.8)).toBe(formatPrice(21.8));
  });
});
