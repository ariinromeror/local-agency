import { describe, expect, it } from "vitest";
import {
  TURNSTILE_SCRIPT_URL,
  turnstileErrorMessage,
  withTurnstileToken,
} from "./turnstile-client";

describe("withTurnstileToken", () => {
  it("adds the token under the field name the Worker reads", () => {
    expect(withTurnstileToken({ code: "PED-ABCD1234" }, "tok-1")).toEqual({
      code: "PED-ABCD1234",
      "cf-turnstile-response": "tok-1",
    });
  });

  it("does not mutate the original order", () => {
    const order = { code: "PED-ABCD1234" };
    withTurnstileToken(order, "tok-1");
    expect(order).toEqual({ code: "PED-ABCD1234" });
  });

  it.each([null, "", "   "])(
    "leaves the order untouched for token %j (Turnstile not configured)",
    (token) => {
      expect(withTurnstileToken({ code: "PED-ABCD1234" }, token)).toEqual({
        code: "PED-ABCD1234",
      });
    },
  );
});

describe("turnstileErrorMessage", () => {
  it("maps turnstile_failed to a message the buyer can act on", () => {
    expect(turnstileErrorMessage("turnstile_failed")).toMatch(/verific/i);
  });

  it("returns null for any other error code", () => {
    expect(turnstileErrorMessage("store_closed")).toBeNull();
    expect(turnstileErrorMessage("")).toBeNull();
  });
});

describe("TURNSTILE_SCRIPT_URL", () => {
  it("loads Cloudflare's api.js with explicit rendering", () => {
    expect(TURNSTILE_SCRIPT_URL).toBe(
      "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit",
    );
  });
});
