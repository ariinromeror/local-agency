import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const eslint = new ESLint({ cwd: ROOT });

/** Lint `code` as if it lived at `filePath`; returns the no-restricted-imports messages. */
async function boundaryErrors(filePath, code) {
  const [result] = await eslint.lintText(code, { filePath });
  return result.messages
    .filter((m) => m.ruleId === "no-restricted-imports")
    .map((m) => m.message);
}

// Cada caso arranca ESLint con la config completa; 30 s es holgura, no un parche.
describe(
  "packages/core import boundaries (AR-09, rule 060 §2)",
  { timeout: 30_000 },
  () => {
    const CORE_FILE = "packages/core/src/zz-boundary-probe.ts";

    it.each([
      ["another workspace package", 'import "@local-saas-engine/templates";'],
      ["a package subpath", 'import "@local-saas-engine/templates/themes";'],
      ["an app by relative path", 'import "../../../apps/web/src/lib/cart";'],
      [
        "an app by a deeper relative path",
        'import x from "../../../../apps/agency-api/src/index";',
      ],
    ])("core cannot import %s", async (_label, code) => {
      expect((await boundaryErrors(CORE_FILE, code)).length).toBeGreaterThan(0);
    });

    it.each([
      ["itself by package name", 'import "@local-saas-engine/core";'],
      ["its own subpath", 'import "@local-saas-engine/core/order";'],
      ["a sibling file", 'import "./order.js";'],
      ["a third-party package", 'import { z } from "zod";'],
    ])("core may import %s", async (_label, code) => {
      expect(await boundaryErrors(CORE_FILE, code)).toEqual([]);
    });

    it("the restriction applies only to packages/core", async () => {
      expect(
        await boundaryErrors(
          "apps/order-worker/src/zz-boundary-probe.ts",
          'import "@local-saas-engine/catalog-sync";',
        ),
      ).toEqual([]);
    });
  },
);
