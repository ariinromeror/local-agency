import { describe, expect, it } from "vitest";
import { CORE_PACKAGE_NAME } from "./index.js";

describe("@local-saas-engine/core", () => {
  it("exports the package name constant", () => {
    expect(CORE_PACKAGE_NAME).toBe("@local-saas-engine/core");
  });
});
