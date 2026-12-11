import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, errorResponse, readBody } from "./http.js";

afterEach(() => vi.restoreAllMocks());

describe("errorResponse", () => {
  it("an ApiError keeps its code and status, nothing else", () => {
    expect(errorResponse(new ApiError("tenant_read_only", 403))).toEqual({
      status: 403,
      body: { error: "tenant_read_only" },
    });
  });

  it("anything else is 500 request_failed without detail; the log redacts tokens", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const jwt = ["eyJhbGciOi", "eyJzdWIiOiIxIn0", "c2lnbmF0dXJl"].join(".");
    const out = errorResponse(new Error(`db down Bearer abc123 ${jwt}`));
    expect(out).toEqual({ status: 500, body: { error: "request_failed" } });
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).toContain("db down");
    expect(logged).not.toContain("abc123");
    expect(logged).not.toContain(jwt);
  });
});

describe("readBody", () => {
  const post = (body: string, headers: Record<string, string> = {}) =>
    new Request("https://owner.example/x", { method: "POST", body, headers });

  it("returns the text of a small body", async () => {
    expect(await readBody(post('{"a":1}'))).toBe('{"a":1}');
  });

  it("413 payload_too_large above 4 KB", async () => {
    await expect(readBody(post("x".repeat(4097)))).rejects.toMatchObject({
      status: 413,
      code: "payload_too_large",
    });
  });

  it("413 when Content-Length already says it is too big", async () => {
    await expect(
      readBody(post("x", { "content-length": "999999" })),
    ).rejects.toMatchObject({ status: 413 });
  });

  it("a body sent in pieces with no Content-Length is refused without reading it all", async () => {
    // 1 000 trozos de 1 KB = 1 MB; el límite es 4 KB. Si se lee todo antes de medir, el Worker
    // carga en memoria lo que mande quien tenga un token válido.
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (pulled >= 1000) return controller.close();
        pulled += 1;
        controller.enqueue(new Uint8Array(1024).fill(120));
      },
    });
    const request = new Request("https://owner.example/x", {
      method: "POST",
      body: stream,
      duplex: "half",
    } as RequestInit);
    expect(request.headers.get("content-length")).toBeNull();

    await expect(readBody(request)).rejects.toMatchObject({
      status: 413,
      code: "payload_too_large",
    });
    expect(pulled).toBeLessThan(20);
  });

  it("a body sent in pieces that fits is read whole, multi-byte text included", async () => {
    const bytes = new TextEncoder().encode('{"name":"Café ñandú 🥖"}');
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        // Un carácter de varios bytes partido entre dos trozos.
        controller.enqueue(bytes.slice(0, 13));
        controller.enqueue(bytes.slice(13));
        controller.close();
      },
    });
    const request = new Request("https://owner.example/x", {
      method: "POST",
      body: stream,
      duplex: "half",
    } as RequestInit);
    expect(await readBody(request)).toBe('{"name":"Café ñandú 🥖"}');
  });

  it("no body at all reads as an empty text", async () => {
    expect(
      await readBody(
        new Request("https://owner.example/x", { method: "POST" }),
      ),
    ).toBe("");
  });
});

describe("errorResponse with a field", () => {
  it("an ApiError with a field adds it to the body, and only then", () => {
    expect(errorResponse(new ApiError("invalid_product", 400, "name"))).toEqual(
      { status: 400, body: { error: "invalid_product", field: "name" } },
    );
    expect(errorResponse(new ApiError("invalid_body", 400))).toEqual({
      status: 400,
      body: { error: "invalid_body" },
    });
  });
});
