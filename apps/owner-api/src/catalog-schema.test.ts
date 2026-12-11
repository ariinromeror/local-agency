import { describe, expect, it } from "vitest";
import { isSkuShape, parseProductInput } from "./catalog-schema.js";
import { ApiError } from "./http.js";

const GOOD = {
  name: "Pan de yuca",
  priceMinor: 250,
  category: "Gorras",
  imageUrls: ["https://x/a.jpg", "https://x/b.jpg"],
};

function failure(raw: unknown): ApiError {
  try {
    parseProductInput(raw);
  } catch (e) {
    expect(e).toBeInstanceOf(ApiError);
    return e as ApiError;
  }
  throw new Error("expected a rejection");
}

describe("parseProductInput (wrapper over the core rules)", () => {
  it("returns the checked product", () => {
    expect(parseProductInput(GOOD)).toMatchObject({
      name: "Pan de yuca",
      category: "Gorras",
      imageUrls: ["https://x/a.jpg", "https://x/b.jpg"],
    });
  });

  it("an invalid field becomes ApiError invalid_product 400 with that field", () => {
    const err = failure({ ...GOOD, imageUrls: [] });
    expect([err.code, err.status, err.field]).toEqual([
      "invalid_product",
      400,
      "photo",
    ]);
    expect(failure({ ...GOOD, category: "" }).field).toBe("category");
  });

  it("a bad body becomes ApiError invalid_body 400", () => {
    for (const raw of [null, "x", { ...GOOD, imageUrls: "a" }]) {
      const err = failure(raw);
      expect([err.code, err.status, err.field]).toEqual([
        "invalid_body",
        400,
        undefined,
      ]);
    }
  });

  it("re-exports isSkuShape", () => {
    expect(isSkuShape("ROPA-001")).toBe(true);
    expect(isSkuShape("a b")).toBe(false);
  });
});
