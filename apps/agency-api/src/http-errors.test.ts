import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ApiError,
  badRequest,
  conflict,
  errorResponse,
  notFound,
  unprocessable,
} from "./http-errors.js";

afterEach(() => vi.restoreAllMocks());

describe("ApiError and its helpers", () => {
  it("carries a code and an HTTP status", () => {
    const e = new ApiError("tenant_not_found", 404);
    expect(e).toBeInstanceOf(Error);
    expect(e.code).toBe("tenant_not_found");
    expect(e.status).toBe(404);
    expect(e.message).toBe("tenant_not_found");
  });

  it.each([
    [badRequest, 400],
    [notFound, 404],
    [conflict, 409],
    [unprocessable, 422],
  ] as const)("helper builds an ApiError with status %#", (helper, status) => {
    const e = helper("some_code");
    expect(e).toBeInstanceOf(ApiError);
    expect(e.code).toBe("some_code");
    expect(e.status).toBe(status);
  });
});

describe("errorResponse (S-08 / V-11)", () => {
  it("a known error answers with its own status and code, nothing else", () => {
    expect(errorResponse(new ApiError("tenant_not_found", 404))).toEqual({
      status: 404,
      body: { error: "tenant_not_found" },
    });
    expect(errorResponse(conflict("already_publishing"))).toEqual({
      status: 409,
      body: { error: "already_publishing" },
    });
  });

  it("an unknown error is a 500 with NO detail", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(
      errorResponse(
        new Error("tenant select failed (500): relation x does not exist"),
      ),
    ).toEqual({ status: 500, body: { error: "request_failed" } });
  });

  it("does not guess the status from the text of the message any more", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    // These used to become 400 / 404 / 409 just because of a substring.
    expect(
      errorResponse(new Error("invalid_input_syntax for type uuid")).status,
    ).toBe(500);
    expect(errorResponse(new Error("tenant_not_found")).status).toBe(500);
    expect(errorResponse(new Error("already_publishing")).status).toBe(500);
    expect(errorResponse(new Error("publish_blocked_billing")).status).toBe(
      500,
    );
  });

  it("logs the detail of an unknown error, with tokens redacted", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    errorResponse(new Error("upstream said Bearer sk-secret-123 is bad"));
    expect(log).toHaveBeenCalledTimes(1);
    const logged = log.mock.calls[0]!.map(String).join(" ");
    expect(logged).toContain("upstream said");
    expect(logged).not.toContain("sk-secret-123");
  });

  it("does not log a known error (it is an expected answer, not a failure)", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    errorResponse(badRequest("invalid_slug"));
    expect(log).not.toHaveBeenCalled();
  });

  it("handles a thrown value that is not an Error", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(errorResponse("boom")).toEqual({
      status: 500,
      body: { error: "request_failed" },
    });
  });
});
