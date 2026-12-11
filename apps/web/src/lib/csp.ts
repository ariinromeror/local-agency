/**
 * Content-Security-Policy and security headers for the static store (audit S-05).
 *
 * Generated at build time because the origins the page talks to (the order Worker, the live
 * catalog, analytics) are configured per business through PUBLIC_* variables. Pure functions so
 * they can be tested; scripts/write-headers.mjs writes the result to dist/_headers.
 */

export type CspInput = {
  orderSubmitUrl?: string | undefined;
  catalogUrl?: string | undefined;
  analyticsUrl?: string | undefined;
  /** PUBLIC_TURNSTILE_SITE_KEY: when set, the Turnstile widget needs its script and frame. */
  turnstileSiteKey?: string | undefined;
};

const TURNSTILE = "https://challenges.cloudflare.com";

/** El CRM, el único sitio que puede mostrar la vista previa de la tienda en un marco. */
const PREVIEW_FRAME_ANCESTOR = "https://crm-agencia.pages.dev";

export type HeadersOptions = {
  /** Build de vista previa: la enmarca solo el CRM y no se indexa. */
  preview?: boolean;
};

/**
 * The origin to put in connect-src, or null if the URL must not be allowed: only https, or http
 * to a loopback address (local preview against the order gateway). Never a wildcard.
 */
function connectOrigin(raw: string | undefined): string | null {
  const value = raw?.trim() ?? "";
  if (value === "") return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const loopback = url.hostname === "127.0.0.1" || url.hostname === "localhost";
  if (url.protocol === "https:" || (url.protocol === "http:" && loopback)) {
    return url.origin;
  }
  return null;
}

export function buildCsp(
  input: CspInput = {},
  options: HeadersOptions = {},
): string {
  const turnstile = (input.turnstileSiteKey?.trim() ?? "") !== "";
  const connect = [
    ...new Set(
      [input.orderSubmitUrl, input.catalogUrl, input.analyticsUrl]
        .map(connectOrigin)
        .filter((o): o is string => o !== null),
    ),
  ];
  return [
    "default-src 'self'",
    // No 'unsafe-inline' and no 'unsafe-eval': every script is an external file (see
    // vite.build.assetsInlineLimit in astro.config.mjs; scripts/write-headers.mjs enforces it).
    `script-src 'self'${turnstile ? ` ${TURNSTILE}` : ""}`,
    `frame-src ${turnstile ? TURNSTILE : "'none'"}`,
    // Inline styles remain (theme variables and Astro's scoped styles); they do not run code.
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    // Catalog images come from the owner's panel and can live on any https host.
    "img-src 'self' data: https:",
    `connect-src ${["'self'", ...connect].join(" ")}`,
    "object-src 'none'",
    `frame-ancestors ${options.preview ? PREVIEW_FRAME_ANCESTOR : "'none'"}`,
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}

/** Cloudflare Pages `_headers` file: the same security headers on every path. */
export function buildHeadersFile(
  input: CspInput = {},
  options: HeadersOptions = {},
): string {
  const preview = options.preview === true;
  const headers = [
    "X-Content-Type-Options: nosniff",
    "Referrer-Policy: strict-origin-when-cross-origin",
    // La vista previa vive dentro de un marco del CRM: frame-ancestors decide quién la enmarca.
    ...(preview ? [] : ["X-Frame-Options: DENY"]),
    "Permissions-Policy: camera=(), microphone=(), geolocation=()",
    "Strict-Transport-Security: max-age=31536000; includeSubDomains; preload",
    `Content-Security-Policy: ${buildCsp(input, options)}`,
    ...(preview ? ["X-Robots-Tag: noindex"] : []),
  ];
  return `/*\n${headers.map((h) => `  ${h}`).join("\n")}\n`;
}

/**
 * Executable inline scripts in a page (the CSP above blocks them). External scripts and data
 * blocks such as JSON-LD are not executed from the page text, so they are not reported.
 */
export function findInlineScripts(html: string): string[] {
  const found: string[] = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = m[1] ?? "";
    if (/\bsrc\s*=/.test(attrs)) continue;
    if (/\btype\s*=\s*["']?(application\/(ld\+)?json)["']?/i.test(attrs))
      continue;
    found.push((m[2] ?? "").trim().slice(0, 80));
  }
  return found;
}
