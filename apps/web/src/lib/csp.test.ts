import { describe, expect, it } from "vitest";
import { buildCsp, buildHeadersFile, findInlineScripts } from "./csp";

const WORKER = "https://order-worker.acme.workers.dev";
const full = {
  orderSubmitUrl: `${WORKER}/orders/telegram-ops`,
  catalogUrl: `${WORKER}/catalog`,
  turnstileSiteKey: "1x00000000000000000000AA",
};

/** The sources listed for one directive, e.g. directive(csp, "script-src"). */
function directive(csp: string, name: string): string[] {
  const part = csp
    .split(";")
    .map((p) => p.trim())
    .find((p) => p.startsWith(`${name} `) || p === name);
  return part ? part.split(/\s+/).slice(1) : [];
}

describe("buildCsp: scripts (S-05)", () => {
  it("never allows inline or eval scripts", () => {
    const sources = directive(buildCsp(full), "script-src");
    expect(sources).not.toContain("'unsafe-inline'");
    expect(sources).not.toContain("'unsafe-eval'");
    expect(sources).toContain("'self'");
  });

  it("allows Turnstile's script and frame only when a site key is configured", () => {
    const on = buildCsp(full);
    expect(directive(on, "script-src")).toContain(
      "https://challenges.cloudflare.com",
    );
    expect(directive(on, "frame-src")).toEqual([
      "https://challenges.cloudflare.com",
    ]);
    const off = buildCsp({ ...full, turnstileSiteKey: "" });
    expect(directive(off, "script-src")).not.toContain(
      "https://challenges.cloudflare.com",
    );
    expect(directive(off, "frame-src")).toEqual(["'none'"]);
  });
});

describe("buildCsp: connect-src", () => {
  it("allows only the page itself and the order Worker, not every https host", () => {
    const sources = directive(buildCsp(full), "connect-src");
    expect(sources).toEqual(["'self'", WORKER]);
    expect(sources).not.toContain("https:");
  });

  it("lists each origin once when the submit and catalog URLs share it", () => {
    expect(
      directive(buildCsp(full), "connect-src").filter((s) => s === WORKER),
    ).toHaveLength(1);
  });

  it("lists both origins when they differ", () => {
    const csp = buildCsp({
      orderSubmitUrl: "https://orders.acme.dev/orders/telegram-ops",
      catalogUrl: "https://catalog.acme.dev/catalog",
    });
    expect(directive(csp, "connect-src")).toEqual([
      "'self'",
      "https://orders.acme.dev",
      "https://catalog.acme.dev",
    ]);
  });

  it("also allows the analytics endpoint (beacon/fetch are subject to connect-src)", () => {
    const csp = buildCsp({
      ...full,
      analyticsUrl: "https://analytics.acme.dev/page-views",
    });
    expect(directive(csp, "connect-src")).toEqual([
      "'self'",
      WORKER,
      "https://analytics.acme.dev",
    ]);
  });

  it("allows a loopback http URL only because it was configured (local preview)", () => {
    const csp = buildCsp({
      orderSubmitUrl: "http://127.0.0.1:8791/orders/telegram-ops",
    });
    expect(directive(csp, "connect-src")).toEqual([
      "'self'",
      "http://127.0.0.1:8791",
    ]);
    expect(directive(buildCsp(full), "connect-src").join(" ")).not.toMatch(
      /127\.0\.0\.1|localhost/,
    );
  });

  it.each([
    undefined,
    "",
    "   ",
    "not a url",
    "http://evil.example/x",
    "javascript:alert(1)",
    "ftp://x.example/y",
  ])("ignores %j (not https and not loopback)", (bad) => {
    expect(
      directive(
        buildCsp({ orderSubmitUrl: bad, catalogUrl: bad }),
        "connect-src",
      ),
    ).toEqual(["'self'"]);
  });
});

describe("buildCsp: the rest of the policy", () => {
  const csp = buildCsp(full);

  it("keeps the restrictive defaults", () => {
    expect(directive(csp, "default-src")).toEqual(["'self'"]);
    expect(directive(csp, "object-src")).toEqual(["'none'"]);
    expect(directive(csp, "base-uri")).toEqual(["'self'"]);
    expect(directive(csp, "form-action")).toEqual(["'self'"]);
    expect(directive(csp, "frame-ancestors")).toEqual(["'none'"]);
  });

  it("still allows the Google Fonts the store uses and catalog images over https", () => {
    expect(directive(csp, "style-src")).toEqual([
      "'self'",
      "'unsafe-inline'",
      "https://fonts.googleapis.com",
    ]);
    expect(directive(csp, "font-src")).toEqual([
      "'self'",
      "https://fonts.gstatic.com",
      "data:",
    ]);
    expect(directive(csp, "img-src")).toEqual(["'self'", "data:", "https:"]);
    // Las fotos de R2 (https://media.mimbri.com) caben en `https:`.
    expect(directive(csp, "img-src")).toContain("https:");
  });
});

describe("buildHeadersFile", () => {
  const file = buildHeadersFile(full);

  it("is a Cloudflare Pages _headers file for every path", () => {
    expect(file.startsWith("/*\n")).toBe(true);
    for (const line of file.split("\n").slice(1).filter(Boolean))
      expect(line).toMatch(/^ {2}[A-Za-z-]+: .+/);
  });

  it("carries the security headers and the generated policy", () => {
    expect(file).toContain("X-Content-Type-Options: nosniff");
    expect(file).toContain("Referrer-Policy: strict-origin-when-cross-origin");
    expect(file).toContain("X-Frame-Options: DENY");
    expect(file).toContain(
      "Strict-Transport-Security: max-age=31536000; includeSubDomains; preload",
    );
    expect(file).toContain(
      "Permissions-Policy: camera=(), microphone=(), geolocation=()",
    );
    expect(file).toContain(`Content-Security-Policy: ${buildCsp(full)}`);
  });
});

describe("findInlineScripts", () => {
  it("finds an executable inline script", () => {
    expect(
      findInlineScripts('<html><script type="module">alert(1)</script></html>'),
    ).toHaveLength(1);
    expect(findInlineScripts("<script>x()</script>")).toHaveLength(1);
  });

  it("ignores external scripts and data blocks such as JSON-LD", () => {
    expect(
      findInlineScripts('<script type="module" src="/_astro/a.js"></script>'),
    ).toEqual([]);
    expect(
      findInlineScripts(
        '<script type="application/ld+json">{"@type":"Store"}</script>',
      ),
    ).toEqual([]);
    expect(
      findInlineScripts('<script type="application/json">{}</script>'),
    ).toEqual([]);
  });

  it("finds each one in a page with several", () => {
    const html =
      '<script>a()</script><script src="/x.js"></script><script type="module">b()</script>';
    expect(findInlineScripts(html)).toHaveLength(2);
  });
});

describe("buildHeadersFile: vista previa dentro del CRM", () => {
  const preview = buildHeadersFile(full, { preview: true });

  it("solo la puede enmarcar el CRM y no se indexa", () => {
    expect(preview).not.toContain("X-Frame-Options");
    expect(preview).toContain("X-Robots-Tag: noindex");
    const csp = preview
      .split("\n")
      .find((l) => l.includes("Content-Security-Policy: "))!
      .split("Content-Security-Policy: ")[1]!;
    expect(directive(csp, "frame-ancestors")).toEqual([
      "https://crm-agencia.pages.dev",
    ]);
  });

  it("sin la opción, la tienda publicada sigue igual", () => {
    expect(buildHeadersFile(full, { preview: false })).toBe(
      buildHeadersFile(full),
    );
    expect(buildHeadersFile(full)).toContain("X-Frame-Options: DENY");
    expect(buildHeadersFile(full)).not.toContain("X-Robots-Tag");
    expect(buildHeadersFile(full)).toContain("frame-ancestors 'none'");
  });
});
