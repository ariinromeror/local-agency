import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

/** `.astro` que ve el comprador. Cada tarea del rediseño agrega los suyos. */
const PUBLIC_FILES: string[] = [
  "apps/web/src/pages/catalogo.astro",
  "apps/web/src/components/ProductCard.astro",
  "apps/web/src/pages/index.astro",
  "apps/web/src/components/SiteHeader.astro",
  "apps/web/src/components/MobileNav.astro",
  "apps/web/src/components/BusinessInfo.astro",
  "apps/web/src/layouts/BaseLayout.astro",
  "apps/web/src/pages/carrito.astro",
  "apps/web/src/components/CartPanel.astro",
  "apps/web/src/pages/checkout.astro",
  "apps/web/src/components/CheckoutChannelNotice.astro",
  "apps/web/src/components/CheckoutEmpty.astro",
  "apps/web/src/components/CheckoutSubmit.astro",
  "apps/web/src/components/CheckoutSuccess.astro",
  "apps/web/src/components/PageHead.astro",
  "apps/web/src/pages/nosotros.astro",
  "apps/web/src/pages/preguntas.astro",
  "apps/web/src/pages/cita.astro",
  "apps/web/src/pages/aviso-legal.astro",
  "apps/web/src/pages/privacidad.astro",
  "apps/web/src/pages/cookies.astro",
  "apps/web/src/components/CookieBanner.astro",
];

/** Jerga técnica que el comprador nunca debe leer. */
const FORBIDDEN: RegExp[] = [
  /\bSKU\b/,
  /Sheet/,
  /\(build\)/,
  /[Ss]napshot/,
  /localStorage/,
  /Canal de este build/,
  /[Ee]ste build/,
  /WhatsApp Cloud/,
];

describe("textos para el comprador", () => {
  for (const file of PUBLIC_FILES) {
    it(`${file} no muestra jerga técnica`, () => {
      // Los comentarios no se pintan: solo cuentan los textos reales.
      const text = readFileSync(resolve(ROOT, file), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/<!--[\s\S]*?-->/g, "")
        // El código de los <script> no se pinta.
        .replace(/<script[\s\S]*?<\/script>/g, "")
        .replace(/(?<![:"'])\/\/.*$/gm, "");
      for (const pattern of FORBIDDEN) {
        expect(text, `${file} contiene ${pattern}`).not.toMatch(pattern);
      }
    });
  }
});
