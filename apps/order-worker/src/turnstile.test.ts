import { describe, expect, it, vi } from "vitest";
import { verifyTurnstile } from "./turnstile.js";

const HOST = "boutique-aurora.pages.dev";
const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

function fetchReturning(body: unknown, status = 200) {
  return vi.fn(async () => Response.json(body, { status }));
}

describe("verifyTurnstile", () => {
  it("returns true when siteverify answers success:true", async () => {
    const f = fetchReturning({ success: true, hostname: HOST });
    expect(
      await verifyTurnstile("tok", "1.2.3.4", "sec", HOST, f as never),
    ).toBe(true);
  });

  it("posts secret, response and remoteip to siteverify", async () => {
    const f = fetchReturning({ success: true, hostname: HOST });
    await verifyTurnstile("tok", "1.2.3.4", "sec", HOST, f as never);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(SITEVERIFY);
    expect(init.method).toBe("POST");
    const body = new URLSearchParams(String(init.body));
    expect(body.get("secret")).toBe("sec");
    expect(body.get("response")).toBe("tok");
    expect(body.get("remoteip")).toBe("1.2.3.4");
  });

  it("omits remoteip when the client IP is unknown", async () => {
    const f = fetchReturning({ success: true, hostname: HOST });
    await verifyTurnstile("tok", "unknown", "sec", HOST, f as never);
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(new URLSearchParams(String(init.body)).has("remoteip")).toBe(false);
  });

  it("returns false when siteverify answers success:false", async () => {
    const f = fetchReturning({ success: false });
    expect(
      await verifyTurnstile("tok", "1.2.3.4", "sec", HOST, f as never),
    ).toBe(false);
  });

  it.each([null, "", "   "])(
    "returns false without calling siteverify for token %j",
    async (token) => {
      const f = fetchReturning({ success: true, hostname: HOST });
      expect(
        await verifyTurnstile(token, "1.2.3.4", "sec", HOST, f as never),
      ).toBe(false);
      expect(f).not.toHaveBeenCalled();
    },
  );

  it("fails closed when the network call throws", async () => {
    const f = vi.fn(async () => {
      throw new Error("network down");
    });
    expect(
      await verifyTurnstile("tok", "1.2.3.4", "sec", HOST, f as never),
    ).toBe(false);
  });

  it("fails closed when siteverify does not return JSON", async () => {
    const f = vi.fn(async () => new Response("<html>oops</html>"));
    expect(
      await verifyTurnstile("tok", "1.2.3.4", "sec", HOST, f as never),
    ).toBe(false);
  });

  it("only accepts success === true (not truthy values)", async () => {
    const f = fetchReturning({ success: "true" });
    expect(
      await verifyTurnstile("tok", "1.2.3.4", "sec", HOST, f as never),
    ).toBe(false);
  });

  it("returns false when the token was issued for another hostname", async () => {
    const f = fetchReturning({
      success: true,
      hostname: "horno-del-barrio.pages.dev",
    });
    expect(
      await verifyTurnstile("tok", "1.2.3.4", "sec", HOST, f as never),
    ).toBe(false);
  });

  it("returns false when siteverify does not report a hostname", async () => {
    const f = fetchReturning({ success: true });
    expect(
      await verifyTurnstile("tok", "1.2.3.4", "sec", HOST, f as never),
    ).toBe(false);
  });
});
