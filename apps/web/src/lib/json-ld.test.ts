import { describe, expect, it } from "vitest";
import { findInlineScripts } from "./csp.js";
import { jsonLdText } from "./json-ld.js";

/** Como lo arma la portada: el JSON va tal cual dentro del bloque. */
function page(data: unknown): string {
  return `<html><body><script type="application/ld+json">${jsonLdText(data)}</script><main>fin</main></body></html>`;
}

describe("jsonLdText", () => {
  it("keeps the data intact for whoever reads the JSON", () => {
    const data = { name: "Pan & Café <Aurora>", url: "/" };
    expect(JSON.parse(jsonLdText(data))).toEqual(data);
  });

  it("text written by the owner cannot close the block and open a script of its own", () => {
    const html = page({
      "@type": "Bakery",
      name: "</script><script>alert(document.cookie)</script>",
      description: "<!-- <script>",
      address: "</SCRIPT ><img src=x onerror=alert(1)>",
    });
    // Un solo cierre de bloque: el del propio JSON-LD.
    expect(html.match(/<\/script/gi)).toHaveLength(1);
    expect(findInlineScripts(html)).toEqual([]);
    expect(html).not.toContain("<img");
  });

  it("the escaped text still reads back the same", () => {
    const name = "</script><b>x</b> <!--";
    expect(JSON.parse(jsonLdText({ name }))).toEqual({ name });
  });
});
