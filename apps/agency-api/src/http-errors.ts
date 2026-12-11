import { safeErrorMessage } from "./supabase.js";

/**
 * An error the API reports to the caller on purpose: a stable `code` and an HTTP `status`.
 * Anything else that gets thrown is an unexpected failure (a bug, the database, a network
 * problem) and is NEVER described to the caller (audit S-08 / V-11).
 */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    /** Where in the request the problem is (e.g. a row of an import); safe to show the caller. */
    readonly where?: { row: number; field?: string },
  ) {
    super(code);
    this.name = "ApiError";
  }
}

export const badRequest = (code: string): ApiError => new ApiError(code, 400);
export const notFound = (code: string): ApiError => new ApiError(code, 404);
export const conflict = (code: string): ApiError => new ApiError(code, 409);
export const unprocessable = (code: string): ApiError =>
  new ApiError(code, 422);

/**
 * The HTTP answer for a thrown value.
 * - ApiError: its own status and `{ error: code }` — nothing else.
 * - Anything else: 500 `{ error: "request_failed" }` with NO detail. The detail goes to the
 *   log (tokens redacted) so whoever runs the Worker can still diagnose it.
 * Server-side problems (status >= 500) are logged even when they are ApiErrors.
 */
export function errorResponse(err: unknown): {
  status: number;
  body: { error: string; row?: number; field?: string };
} {
  if (err instanceof ApiError) {
    if (err.status >= 500) console.error("[agency-api]", err.code);
    return { status: err.status, body: { error: err.code, ...err.where } };
  }
  console.error("[agency-api]", safeErrorMessage(err));
  return { status: 500, body: { error: "request_failed" } };
}
