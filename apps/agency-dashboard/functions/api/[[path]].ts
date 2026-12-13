/**
 * Same-origin proxy: browser → /api/* → agency-api Worker.
 * Auth to Worker: Access Service Token only (never forward browser cookies).
 */

interface Env {
  AGENCY_API_ORIGIN: string;
  CF_ACCESS_CLIENT_ID: string;
  CF_ACCESS_CLIENT_SECRET: string;
  /** Equipo de Zero Trust (`algo.cloudflareaccess.com`). Con `CF_ACCESS_AUD` activa la verificación del login. */
  CF_ACCESS_TEAM_DOMAIN?: string;
  /** Etiqueta AUD de la aplicación de Access del CRM (no es un secreto). */
  CF_ACCESS_AUD?: string;
}

type PagesContext = {
  request: Request;
  env: Env;
  params: { path?: string | string[] };
};

const UUID =
  "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";

type RouteRule = { method: string; pattern: RegExp };

const ALLOWED_ROUTES: RouteRule[] = [
  { method: "GET", pattern: /^\/health$/ },
  { method: "GET", pattern: /^\/countries$/ },
  { method: "GET", pattern: /^\/plans$/ },
  { method: "GET", pattern: /^\/verticals$/ },
  { method: "GET", pattern: /^\/provisioning\/queue$/ },
  { method: "POST", pattern: /^\/broadcast\/dry-run$/ },
  { method: "GET", pattern: /^\/publish\/summary$/ },
  { method: "GET", pattern: /^\/usage$/ },
  { method: "GET", pattern: /^\/tenants$/ },
  { method: "POST", pattern: /^\/tenants$/ },
  { method: "GET", pattern: new RegExp(`^/tenants/${UUID}$`) },
  { method: "PATCH", pattern: new RegExp(`^/tenants/${UUID}$`) },
  { method: "DELETE", pattern: new RegExp(`^/tenants/${UUID}$`) },
  {
    method: "GET",
    pattern: new RegExp(`^/tenants/${UUID}/delete-summary$`),
  },
  { method: "GET", pattern: new RegExp(`^/tenants/${UUID}/restaurant$`) },
  { method: "GET", pattern: new RegExp(`^/tenants/${UUID}/payments$`) },
  { method: "POST", pattern: new RegExp(`^/tenants/${UUID}/payments$`) },
  { method: "GET", pattern: new RegExp(`^/tenants/${UUID}/owner$`) },
  { method: "POST", pattern: new RegExp(`^/tenants/${UUID}/owner$`) },
  { method: "PATCH", pattern: new RegExp(`^/tenants/${UUID}/owner$`) },
  { method: "GET", pattern: new RegExp(`^/tenants/${UUID}/catalog$`) },
  { method: "POST", pattern: new RegExp(`^/tenants/${UUID}/catalog/import$`) },
  { method: "POST", pattern: new RegExp(`^/tenants/${UUID}/catalog/delete$`) },
  {
    method: "POST",
    pattern: new RegExp(`^/tenants/${UUID}/catalog/photo-upload$`),
  },
  { method: "GET", pattern: new RegExp(`^/tenants/${UUID}/provisioning$`) },
  {
    method: "POST",
    pattern: new RegExp(`^/tenants/${UUID}/provisioning/advance$`),
  },
  {
    method: "POST",
    pattern: new RegExp(`^/tenants/${UUID}/provisioning/telegram-start$`),
  },
  { method: "GET", pattern: new RegExp(`^/tenants/${UUID}/publish$`) },
  { method: "POST", pattern: new RegExp(`^/tenants/${UUID}/publish$`) },
  { method: "POST", pattern: new RegExp(`^/tenants/${UUID}/domain$`) },
  { method: "POST", pattern: new RegExp(`^/tenants/${UUID}/publish/check$`) },
  { method: "POST", pattern: new RegExp(`^/tenants/${UUID}/alta/check$`) },
  { method: "POST", pattern: new RegExp(`^/tenants/${UUID}/alta/confirm$`) },
];

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

const TEAM_DOMAIN_RE = /^[a-z0-9-]+\.cloudflareaccess\.com$/;

function b64urlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const b64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64.padEnd(Math.ceil(b64.length / 4) * 4, "="));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

function decodePart(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(
      new TextDecoder().decode(b64urlToBytes(value)),
    );
    return parsed && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * Comprueba que la petición pasó de verdad por Cloudflare Access: firma RS256 con las claves
 * del equipo, `aud` de esta aplicación, emisor y caducidad. Sin `CF_ACCESS_AUD` y
 * `CF_ACCESS_TEAM_DOMAIN` no se comprueba (compatibilidad hasta configurarlos); con ellos puestos,
 * una petición sin un JWT válido se rechaza aunque alguna dirección quede fuera de Access.
 */
async function accessLoginIsValid(
  request: Request,
  env: Env,
): Promise<boolean> {
  const team = (env.CF_ACCESS_TEAM_DOMAIN ?? "").trim().toLowerCase();
  const aud = (env.CF_ACCESS_AUD ?? "").trim();
  if (!team && !aud) return true;
  if (!TEAM_DOMAIN_RE.test(team) || !aud) return false;

  const token = request.headers.get("Cf-Access-Jwt-Assertion") ?? "";
  const parts = token.split(".");
  if (parts.length !== 3) return false;
  const [h, p, sig] = parts as [string, string, string];
  const header = decodePart(h);
  const payload = decodePart(p);
  if (!header || !payload || header["alg"] !== "RS256") return false;

  const claimAud = payload["aud"];
  const audOk = Array.isArray(claimAud)
    ? claimAud.includes(aud)
    : claimAud === aud;
  const exp = payload["exp"];
  if (!audOk || payload["iss"] !== `https://${team}`) return false;
  if (typeof exp !== "number" || exp * 1000 <= Date.now()) return false;

  try {
    const res = await fetch(`https://${team}/cdn-cgi/access/certs`);
    if (!res.ok) return false;
    const certs = (await res.json()) as {
      keys?: Array<JsonWebKey & { kid?: string }>;
    };
    const jwk = certs.keys?.find((k) => k.kid === header["kid"]);
    if (!jwk) return false;
    const key = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );
    return await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      b64urlToBytes(sig),
      new TextEncoder().encode(`${h}.${p}`),
    );
  } catch {
    return false;
  }
}

/**
 * Anti-CSRF: un cambio (POST, PATCH, DELETE) solo se acepta si viene de esta misma web
 * (`Origin` igual al de la dirección, o `Sec-Fetch-Site: same-origin`). Un formulario de otro
 * sitio no puede cambiar el `Origin`.
 */
function isSameOriginChange(request: Request): boolean {
  if (request.method === "GET" || request.method === "HEAD") return true;
  const origin = request.headers.get("Origin");
  if (origin) return origin === new URL(request.url).origin;
  return request.headers.get("Sec-Fetch-Site") === "same-origin";
}

function backendPath(pathParam: string | string[] | undefined): string {
  if (pathParam === undefined) return "/";
  const parts = Array.isArray(pathParam) ? pathParam : [pathParam];
  const joined = parts.filter(Boolean).join("/");
  return joined ? `/${joined}` : "/";
}

function isAllowed(method: string, path: string): boolean {
  return ALLOWED_ROUTES.some(
    (rule) => rule.method === method && rule.pattern.test(path),
  );
}

export async function onRequest(context: PagesContext): Promise<Response> {
  const { request, env, params } = context;

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: { "Cache-Control": "no-store" },
    });
  }

  if (!isSameOriginChange(request)) {
    return json(403, { error: "origin_not_allowed" });
  }
  if (!(await accessLoginIsValid(request, env))) {
    return json(401, { error: "access_login_required" });
  }

  const path = backendPath(params.path);
  if (!isAllowed(request.method, path)) {
    return json(404, { error: "not_found" });
  }

  const origin = (env.AGENCY_API_ORIGIN ?? "").replace(/\/$/, "");
  const clientId = env.CF_ACCESS_CLIENT_ID ?? "";
  const clientSecret = env.CF_ACCESS_CLIENT_SECRET ?? "";

  if (!origin.startsWith("https://")) {
    return json(500, {
      error: "proxy_misconfigured",
      detail: "AGENCY_API_ORIGIN",
    });
  }
  if (!clientId || !clientSecret) {
    return json(500, {
      error: "proxy_misconfigured",
      detail: "CF_ACCESS_CLIENT_ID_OR_SECRET",
    });
  }

  const target = new URL(path, `${origin}/`);
  target.search = new URL(request.url).search;

  const headers = new Headers();
  const contentType = request.headers.get("Content-Type");
  if (contentType) headers.set("Content-Type", contentType);
  headers.set("CF-Access-Client-Id", clientId);
  headers.set("CF-Access-Client-Secret", clientSecret);
  // Omit Cookie, Authorization, Cf-Access-Jwt-Assertion, and other browser session headers.

  const init: RequestInit = {
    method: request.method,
    headers,
    redirect: "manual",
  };
  if (request.method !== "GET" && request.method !== "HEAD") {
    init.body = await request.arrayBuffer();
  }

  let upstream: Response;
  try {
    upstream = await fetch(target.toString(), init);
  } catch {
    return json(502, { error: "upstream_unreachable" });
  }

  const outHeaders = new Headers();
  const upstreamCt = upstream.headers.get("Content-Type");
  if (upstreamCt) outHeaders.set("Content-Type", upstreamCt);
  outHeaders.set("Cache-Control", "no-store");

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: outHeaders,
  });
}
