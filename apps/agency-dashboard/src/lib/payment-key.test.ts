import { describe, expect, it } from "vitest";
import { createPaymentKey } from "./payment-key";

function counter() {
  let n = 0;
  return () => `key-${++n}`;
}

describe("createPaymentKey (V-06)", () => {
  it("returns the same key on every read, so a double click sends one key", () => {
    const k = createPaymentKey(counter());
    expect(k.get()).toBe("key-1");
    expect(k.get()).toBe("key-1");
  });

  it("renew() gives the next payment a new key", () => {
    const k = createPaymentKey(counter());
    const first = k.get();
    k.renew();
    expect(k.get()).not.toBe(first);
    expect(k.get()).toBe("key-2");
  });

  it("generates a UUID by default", () => {
    expect(createPaymentKey().get()).toMatch(/^[0-9a-f-]{36}$/);
  });
});
