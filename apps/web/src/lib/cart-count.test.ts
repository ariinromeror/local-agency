import { afterEach, describe, expect, it, vi } from "vitest";
import { addToCart, cartCount, clearCart } from "./cart";

describe("cartCount", () => {
  it("carrito vacío es 0", () => {
    expect(cartCount([])).toBe(0);
  });

  it("suma las cantidades", () => {
    expect(
      cartCount([
        { sku: "A", qty: 2 },
        { sku: "B", qty: 3 },
      ]),
    ).toBe(5);
  });
});

describe("evento cart:changed", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubBrowser() {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    const target = new EventTarget();
    vi.stubGlobal("window", target);
    const seen: string[] = [];
    target.addEventListener("cart:changed", (e) => seen.push(e.type));
    return seen;
  }

  it("se emite al guardar y al vaciar el carrito", () => {
    const seen = stubBrowser();
    addToCart("PAN-1", 1);
    clearCart();
    expect(seen).toEqual(["cart:changed", "cart:changed"]);
  });
});
