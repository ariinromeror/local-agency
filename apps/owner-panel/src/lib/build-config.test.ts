import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import config from "../../astro.config.mjs";

describe("construcción del panel", () => {
  it("sin barra final: /platos se sirve directo (sin reenvío a /platos/)", () => {
    expect(config.build?.format).toBe("file");
  });

  it("precarga la página siguiente al pasar el ratón o al verse el enlace", () => {
    const prefetch = config.prefetch;
    expect(prefetch).toMatchObject({
      prefetchAll: true,
      defaultStrategy: "hover",
    });
  });

  it("los enlaces del menú se precargan al verse (en el móvil no hay «pasar el ratón»)", () => {
    const menu = readFileSync(
      new URL("../components/NavMenu.astro", import.meta.url),
      "utf8",
    );
    expect(menu).toContain('data-astro-prefetch="viewport"');
  });
});
