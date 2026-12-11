import { describe, expect, it } from "vitest";
import { timingSafeEqualString } from "@local-saas-engine/core/timing-safe";

describe("timingSafeEqualString (wa-gateway verify token)", () => {
  it("matches equal strings", () => {
    expect(timingSafeEqualString("abc", "abc")).toBe(true);
  });

  it("rejects different strings", () => {
    expect(timingSafeEqualString("abc", "abd")).toBe(false);
  });
});
