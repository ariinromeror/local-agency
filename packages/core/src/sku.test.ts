import { describe, expect, it } from "vitest";
import { SKU_PATTERN } from "./sku.js";

describe("SKU_PATTERN", () => {
  it("accepts uppercase alphanumeric with hyphen", () => {
    expect(SKU_PATTERN.test("CAKE-01")).toBe(true);
  });

  it("rejects lowercase before normalization", () => {
    expect(SKU_PATTERN.test("cake-01")).toBe(false);
  });

  it("rejects spaces and symbols", () => {
    expect(SKU_PATTERN.test("CAKE 01")).toBe(false);
    expect(SKU_PATTERN.test("CAKE@01")).toBe(false);
  });

  it("limits the length to 2–64", () => {
    expect(SKU_PATTERN.test("A")).toBe(false);
    expect(SKU_PATTERN.test("A".repeat(64))).toBe(true);
    expect(SKU_PATTERN.test("A".repeat(65))).toBe(false);
  });
});
