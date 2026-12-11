import eslint from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";
import eslintConfigPrettier from "eslint-config-prettier";

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/node_modules/**",
      "**/*.tsbuildinfo",
      "**/.astro/**",
      "apps/web/src/env.d.ts",
      "apps/agency-dashboard/src/env.d.ts",
      "apps/owner-panel/src/env.d.ts",
      "apps/agency-api/.wrangler/**",
      // herramientas locales de IA, fuera de git
      ".agents/**",
      ".playwright-mcp/**",
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: { ...globals.node },
    },
    rules: {
      // A leading underscore marks an intentionally unused name (stubs, test doubles, destructuring).
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
    },
  },
  {
    // Rule 060 §2: packages/core depends on nobody. Without this, a wrong import would only be
    // caught in review (audit AR-09).
    files: ["packages/core/**/*.{ts,mjs}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "@local-saas-engine/*",
                "!@local-saas-engine/core",
                "!@local-saas-engine/core/*",
              ],
              message:
                "packages/core must not import other workspace packages (rule 060 §2).",
            },
            {
              group: ["**/apps/**"],
              message:
                "packages/core must not import from apps/* (rule 060 §2).",
            },
          ],
        },
      ],
    },
  },
  eslintConfigPrettier,
);
