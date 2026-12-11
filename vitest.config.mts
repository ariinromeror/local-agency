import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: [
      "packages/*/src/**/*.test.ts",
      "apps/*/src/**/*.test.ts",
      "n8n/**/*.test.ts",
      "ops/**/*.test.mjs",
    ],
    environment: "node",
  },
});
