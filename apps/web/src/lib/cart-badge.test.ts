import { describe, expect, it } from "vitest";
import { cartBadgeText, cartLinkLabel } from "./cart-badge";

describe("cartLinkLabel", () => {
  it("dice que el carrito está vacío", () => {
    expect(cartLinkLabel(0)).toBe("Carrito, vacío");
  });

  it("usa singular con un producto", () => {
    expect(cartLinkLabel(1)).toBe("Carrito, 1 producto");
  });

  it("usa plural con varios productos", () => {
    expect(cartLinkLabel(4)).toBe("Carrito, 4 productos");
  });
});

describe("cartBadgeText", () => {
  it("muestra el número tal cual hasta 99", () => {
    expect(cartBadgeText(7)).toBe("7");
    expect(cartBadgeText(99)).toBe("99");
  });

  it("abrevia a partir de 100", () => {
    expect(cartBadgeText(100)).toBe("99+");
  });
});
