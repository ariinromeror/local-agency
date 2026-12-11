import { parseAllowedOrigins } from "./env.js";

export function corsHeaders(
  request: Request,
  allowedOriginsRaw: string | undefined,
): HeadersInit {
  const origin = request.headers.get("Origin");
  const allowed = parseAllowedOrigins(allowedOriginsRaw);
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
  if (origin && allowed.includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

export function isOriginAllowed(
  request: Request,
  allowedOriginsRaw: string | undefined,
): boolean {
  const origin = request.headers.get("Origin");
  if (!origin) return false;
  return parseAllowedOrigins(allowedOriginsRaw).includes(origin);
}
