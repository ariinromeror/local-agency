import { afterEach, describe, expect, it, vi } from "vitest";
import {
  STORE_CURRENCY,
  addToCart,
  cartOptionsLabel,
  resolveStoreCurrency,
} from "./cart";

describe("resolveStoreCurrency (T48)", () => {
  it.each([
    ["COP", "COP"],
    ["cop", "COP"],
    [" eur ", "EUR"],
    ["USD", "USD"],
  ])("accepts %j as %s", (raw, expected) => {
    expect(resolveStoreCurrency(raw)).toBe(expected);
  });

  it.each([undefined, "", "   ", "dollars", "US", "U$D", "12A"])(
    "falls back to USD for %j",
    (raw) => {
      expect(resolveStoreCurrency(raw)).toBe("USD");
    },
  );

  it("the build constant defaults to USD when PUBLIC_STORE_CURRENCY is not set", () => {
    expect(STORE_CURRENCY).toBe("USD");
  });
});

describe("cartOptionsLabel", () => {
  it("color y talla se leen «Negro · M»", () => {
    expect(cartOptionsLabel({ color: "Negro", talla: "M" })).toBe("Negro · M");
  });
  it("solo color o solo talla", () => {
    expect(cartOptionsLabel({ color: "Negro" })).toBe("Negro");
    expect(cartOptionsLabel({ talla: "M" })).toBe("M");
  });
  it("un producto viejo con { opcion } se lee igual que hoy", () => {
    expect(cartOptionsLabel({ opcion: "M" })).toBe("M");
  });
  it("sin opciones, vacío", () => {
    expect(cartOptionsLabel(undefined)).toBe("");
    expect(cartOptionsLabel({})).toBe("");
  });
});

describe("líneas del carrito con color", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("«Negro · M» y «Rojo · M» son líneas distintas; repetir una suma cantidad", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    });
    addToCart("ROPA-001", 1, { color: "Negro", talla: "M" });
    addToCart("ROPA-001", 1, { color: "Rojo", talla: "M" });
    const next = addToCart("ROPA-001", 2, { talla: "M", color: "Negro" });
    expect(next).toHaveLength(2);
    expect(next.find((i) => i.options?.color === "Negro")?.qty).toBe(3);
    expect(next.find((i) => i.options?.color === "Rojo")?.qty).toBe(1);
  });
});
