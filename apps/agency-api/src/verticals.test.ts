import { describe, expect, it } from "vitest";
import { THEMES, isKnownTheme } from "./verticals.js";

describe("temas del catálogo", () => {
  it("soft-beauty se muestra como «Boutique» en el CRM", () => {
    expect(THEMES).toContainEqual({ id: "soft-beauty", label: "Boutique" });
    expect(isKnownTheme("soft-beauty")).toBe(true);
  });
});
