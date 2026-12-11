import { describe, expect, it } from "vitest";
import { timingSafeEqualString } from "./timing-safe.js";

describe("timingSafeEqualString", () => {
  it("matches equal strings, including empty ones", () => {
    expect(timingSafeEqualString("abc", "abc")).toBe(true);
    expect(timingSafeEqualString("", "")).toBe(true);
  });

  it("rejects strings that differ in one character", () => {
    expect(timingSafeEqualString("abc", "abd")).toBe(false);
  });

  it("rejects different lengths, even when one is a prefix of the other", () => {
    expect(timingSafeEqualString("abc", "abcd")).toBe(false);
    expect(timingSafeEqualString("abcd", "abc")).toBe(false);
    expect(timingSafeEqualString("", "a")).toBe(false);
  });

  it("compares bytes, so multi-byte characters work", () => {
    expect(timingSafeEqualString("ñandú", "ñandú")).toBe(true);
    expect(timingSafeEqualString("ñandú", "nandu")).toBe(false);
  });

  it("is a subpath export of the package", async () => {
    const mod = await import("@local-saas-engine/core/timing-safe");
    expect(mod.timingSafeEqualString("x", "x")).toBe(true);
  });
});
