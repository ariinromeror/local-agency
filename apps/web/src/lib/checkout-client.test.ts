import { describe, expect, it } from "vitest";
import {
  CLOSED_MSG,
  UNAVAILABLE_MSG,
  buildOrderPayload,
  emptyHints,
  evaluateForm,
  formatMoney,
  isSubmitUrlOk,
  optionsLabel,
  submitErrorMessage,
  summarizeCart,
} from "./checkout-client";

const ITEMS = [{ sku: "PAN-01", qty: 2, options: { opcion: "Sin semillas" } }];
const PRICES = new Map([["PAN-01", 10.9]]);

describe("buildOrderPayload", () => {
  it("returns the body the order Worker expects", () => {
    const r = buildOrderPayload({
      items: ITEMS,
      prices: PRICES,
      buyerName: "Ana Pérez",
      buyerPhone: "593991234567",
      method: "pickup",
      address: "",
      allowed: ["pickup", "delivery"],
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.payload).toMatchObject({
      channel: "telegram_ops",
      buyerName: "Ana Pérez",
      buyerPhone: "593991234567",
      fulfillmentMethod: "pickup",
      items: ITEMS,
      deliveryAddress: null,
      currency: "USD",
    });
    expect(r.payload.code).toMatch(/^PED-[A-Z0-9]{8}$/);
    expect(r.code).toBe(r.payload.code);
    expect(r.buyerName).toBe("Ana Pérez");
  });

  it("includes the address only for delivery", () => {
    const r = buildOrderPayload({
      items: ITEMS,
      prices: PRICES,
      buyerName: "Ana Pérez",
      buyerPhone: "593991234567",
      method: "delivery",
      address: "Calle 5 N 12",
      allowed: ["delivery"],
    });
    expect(r.ok && r.payload.deliveryAddress).toBe("Calle 5 N 12");
  });

  it("fails with a message when the method is not allowed", () => {
    const r = buildOrderPayload({
      items: ITEMS,
      prices: PRICES,
      buyerName: "Ana Pérez",
      buyerPhone: "593991234567",
      method: "delivery",
      address: "Calle 5 N 12",
      allowed: ["pickup"],
    });
    expect(r.ok).toBe(false);
  });
});

describe("evaluateForm", () => {
  const base = {
    name: "Ana Pérez",
    method: "pickup" as const,
    address: "",
    dial: "593",
    local: "991234567",
    consent: true,
    allowed: ["pickup", "delivery"] as ("pickup" | "delivery")[],
    itemCount: 1,
    storeClosed: false,
  };

  it("a complete form can be submitted", () => {
    const r = evaluateForm(base);
    expect(r).toMatchObject({
      error: null,
      buyerName: "Ana Pérez",
      buyerPhone: "593991234567",
      canSubmit: true,
    });
  });

  it.each([
    ["no consent", { consent: false }],
    ["empty cart", { itemCount: 0 }],
    ["store closed", { storeClosed: true }],
    ["empty name", { name: "" }],
    ["empty phone", { local: "" }],
  ])("cannot submit: %s", (_label, over) => {
    expect(evaluateForm({ ...base, ...over }).canSubmit).toBe(false);
  });

  it("an HTML name shows the name hint and blocks submit", () => {
    const r = evaluateForm({ ...base, name: "<b>Ana</b>" });
    expect(r.error).toMatch(/nombre/i);
    expect(r.canSubmit).toBe(false);
    expect(r.buyerName).toBeNull();
  });

  it("a bad phone shows the phone hint", () => {
    const r = evaluateForm({ ...base, local: "12ab" });
    expect(r.error).toMatch(/código de país|país/i);
    expect(r.buyerPhone).toBeNull();
  });

  it("delivery without an address blocks submit without an error message yet", () => {
    const r = evaluateForm({ ...base, method: "delivery", address: "" });
    expect(r.canSubmit).toBe(false);
    expect(r.error).toBeNull();
  });

  it("delivery with a bad address shows the address hint", () => {
    const r = evaluateForm({ ...base, method: "delivery", address: "ab" });
    expect(r.error).toMatch(/calle/i);
    expect(r.canSubmit).toBe(false);
  });
});

describe("emptyHints", () => {
  const none = {
    nameBlurred: false,
    phoneBlurred: false,
    addressBlurred: false,
    submitAttempted: false,
  };
  const empty = {
    name: "",
    local: "",
    address: "",
    method: "delivery" as const,
  };

  it("shows nothing before the user touches the form", () => {
    expect(emptyHints({ ...empty, ...none })).toEqual({
      name: false,
      phone: false,
      address: false,
    });
  });

  it("shows the hint of a blurred empty field", () => {
    expect(emptyHints({ ...empty, ...none, nameBlurred: true }).name).toBe(
      true,
    );
  });

  it("shows every empty hint after a submit attempt, but the address only for delivery", () => {
    expect(emptyHints({ ...empty, ...none, submitAttempted: true })).toEqual({
      name: true,
      phone: true,
      address: true,
    });
    expect(
      emptyHints({ ...empty, method: "pickup", ...none, submitAttempted: true })
        .address,
    ).toBe(false);
  });

  it("hides the hint once the field has text", () => {
    expect(
      emptyHints({ ...empty, name: "Ana", ...none, submitAttempted: true })
        .name,
    ).toBe(false);
  });
});

describe("summarizeCart", () => {
  it("prices lines from the price map and totals them in minor units", () => {
    const s = summarizeCart(
      ITEMS,
      { "PAN-01": 10.9 },
      { "PAN-01": "Pan de masa madre" },
    );
    expect(s.totalMinor).toBe(2180);
    expect(s.lines).toEqual([
      {
        sku: "PAN-01",
        name: "Pan de masa madre",
        qty: 2,
        option: "Sin semillas",
        lineMajor: 21.8,
      },
    ]);
  });

  it("an unknown sku costs 0 and uses the sku as its name", () => {
    const s = summarizeCart([{ sku: "X-1", qty: 3 }], {}, {});
    expect(s.totalMinor).toBe(0);
    expect(s.lines[0]).toMatchObject({ name: "X-1", option: "" });
  });
});

describe("helpers", () => {
  it("optionsLabel joins option values", () => {
    expect(
      optionsLabel({ sku: "A", qty: 1, options: { a: "x", b: "y" } }),
    ).toBe("x, y");
    expect(optionsLabel({ sku: "A", qty: 1 })).toBe("");
  });

  it("formatMoney formats USD", () => {
    expect(formatMoney(21.8)).toContain("21,80");
  });

  it.each([
    ["https://order-worker.acme.workers.dev/orders/telegram-ops", true],
    ["http://127.0.0.1:8791/orders/telegram-ops", true],
    ["http://localhost:8791/x", true],
    ["http://evil.example/orders", false],
    ["ftp://x", false],
    ["", false],
  ])("isSubmitUrlOk(%s) = %s", (url, ok) => {
    expect(isSubmitUrlOk(url)).toBe(ok);
  });

  it("maps server errors to buyer-facing messages", () => {
    expect(submitErrorMessage("turnstile_failed")).toMatch(/persona/);
    expect(submitErrorMessage("sku_unavailable:PAN-01")).toBe(UNAVAILABLE_MSG);
    expect(submitErrorMessage("store_closed")).toBe(CLOSED_MSG);
    for (const msg of [
      CLOSED_MSG,
      UNAVAILABLE_MSG,
      submitErrorMessage("otro"),
    ]) {
      expect(msg).toMatch(/(vuelve|revisa|intenta|escr[ií]benos)/i);
    }
    expect(submitErrorMessage("")).toMatch(/No pudimos enviar el pedido/);
    expect(submitErrorMessage("anything_else")).toMatch(
      /No pudimos enviar el pedido/,
    );
  });
});
