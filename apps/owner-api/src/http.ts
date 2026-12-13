/**
 * An error the API reports to the caller on purpose: a stable `code` and an HTTP `status`.
 * Anything else that gets thrown is an unexpected failure (a bug, the database) and is NEVER
 * described to the caller. Same contract as apps/agency-api (an app never imports another app).
 */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    /** The form field a 400 is about (`invalid_product`, `invalid_kitchen`). */
    readonly field?: string,
    /** Text in Spanish for the owner, when the code alone is not enough (e.g. which dishes use an ingredient). */
    readonly userMessage?: string,
  ) {
    super(code);
    this.name = "ApiError";
  }
}

/** Error text that is safe to log: bearer tokens, JWTs and Supabase secret keys are hidden. */
export function safeErrorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : "unknown_error";
  return message
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+/g, "[redacted]")
    .replace(/sb_(secret|publishable)_\S+/g, "[redacted]");
}

/**
 * The HTTP answer for a thrown value.
 * - ApiError: its own status and `{ error: code }` — nothing else.
 * - Anything else: 500 `{ error: "request_failed" }` with NO detail; the detail goes to the log.
 * Server-side problems (status >= 500) are logged even when they are ApiErrors.
 */
export function errorResponse(err: unknown): {
  status: number;
  body: { error: string; field?: string; message?: string };
} {
  if (err instanceof ApiError) {
    if (err.status >= 500) console.error("[owner-api]", err.code);
    return {
      status: err.status,
      body: {
        error: err.code,
        ...(err.field === undefined ? {} : { field: err.field }),
        ...(err.userMessage === undefined ? {} : { message: err.userMessage }),
      },
    };
  }
  console.error("[owner-api]", safeErrorMessage(err));
  return { status: 500, body: { error: "request_failed" } };
}

export function json(
  body: unknown,
  status: number,
  extra: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "cache-control": "no-store",
      ...extra,
    },
  });
}

const MAX_BODY_BYTES = 4096;

/**
 * Reads a request body as text; 413 `payload_too_large` above 4 KB. The size is checked before
 * reading (Content-Length) and WHILE reading, piece by piece: a body sent in chunks has no
 * Content-Length, and reading it whole first would let a single caller fill the Worker's memory.
 */
export async function readBody(request: Request): Promise<string> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    throw new ApiError("payload_too_large", 413);
  }
  if (!request.body) return "";

  const reader = request.body.getReader();
  const bytes = new Uint8Array(MAX_BODY_BYTES);
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (length + value.byteLength > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => {});
      throw new ApiError("payload_too_large", 413);
    }
    bytes.set(value, length);
    length += value.byteLength;
  }
  return new TextDecoder().decode(bytes.subarray(0, length));
}
