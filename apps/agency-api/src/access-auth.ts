import { timingSafeEqualString } from "@local-saas-engine/core/timing-safe";
import { isOriginAllowed } from "./cors.js";
import type { AgencyApiEnv } from "./env.js";

export type AgencyAuthMode = "service-token" | "origin-only";

export function resolveAuthMode(env: {
  AGENCY_API_AUTH_MODE?: string;
  CF_ACCESS_CLIENT_ID?: string;
  CF_ACCESS_CLIENT_SECRET?: string;
}): AgencyAuthMode {
  const raw = (env.AGENCY_API_AUTH_MODE ?? "").trim().toLowerCase();
  // Fail-closed: origin-only (forgeable Origin header) only when asked for explicitly.
  // Anything else — including unset mode and missing secrets — requires the service token.
  return raw === "origin-only" ? "origin-only" : "service-token";
}

export function hasValidServiceToken(
  request: Request,
  env: { CF_ACCESS_CLIENT_ID?: string; CF_ACCESS_CLIENT_SECRET?: string },
): boolean {
  const expectedId = env.CF_ACCESS_CLIENT_ID?.trim() ?? "";
  const expectedSecret = env.CF_ACCESS_CLIENT_SECRET?.trim() ?? "";
  if (!expectedId || !expectedSecret) return false;
  const id = request.headers.get("CF-Access-Client-Id")?.trim() ?? "";
  const secret = request.headers.get("CF-Access-Client-Secret")?.trim() ?? "";
  return (
    timingSafeEqualString(id, expectedId) &&
    timingSafeEqualString(secret, expectedSecret)
  );
}

export function isCallerAuthorized(
  request: Request,
  env: AgencyApiEnv,
  opts: { path: string; method: string },
): boolean {
  if (opts.method === "GET" && opts.path === "/health") return true;

  const mode = resolveAuthMode(env);
  if (mode === "service-token") {
    return hasValidServiceToken(request, env);
  }
  return isOriginAllowed(request, env.AGENCY_DASHBOARD_ORIGINS);
}
