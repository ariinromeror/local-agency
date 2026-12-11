import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import {
  BUYER_NAME_HINT,
  CHECKOUT_DIAL_OPTIONS,
  DELIVERY_ADDRESS_HINT,
  PHONE_VALIDATION_HINT,
  buildTelegramOpsCheckoutOrder,
  buildWhatsAppLink,
  calculateTotal,
  cartItemSchema,
  composeBuyerPhone,
  formatOrderPayload,
  generateOrderCode,
  generateOrderMessage,
  generateAppointmentCode,
  recalculateOrderTotalMinor,
  resolveFulfillmentMethods,
  resolveOrderChannel,
  validateBuyerName,
  validateDeliveryAddress,
  validateOrderFulfillment,
  validatePhoneNumber,
} from "./order.js";
import { signOrder } from "./order-sign.js";

describe("textos de ayuda del comprador", () => {
  it("no mencionan HTML y piden la dirección completa", () => {
    expect(BUYER_NAME_HINT).not.toMatch(/html/i);
    expect(DELIVERY_ADDRESS_HINT).not.toMatch(/html/i);
    expect(DELIVERY_ADDRESS_HINT).toMatch(/calle/i);
    expect(DELIVERY_ADDRESS_HINT).toMatch(/casa o apartamento/i);
  });
});

describe("cartItemSchema", () => {
  it("accepts a valid cart item", () => {
    const item = cartItemSchema.parse({
      sku: "pan-01",
      qty: 2,
      options: { corte: "Con semillas" },
    });
    expect(item.sku).toBe("PAN-01");
    expect(item.qty).toBe(2);
    expect(item.options).toEqual({ corte: "Con semillas" });
  });

  it("rejects qty ≤ 0", () => {
    expect(() => cartItemSchema.parse({ sku: "PAN-01", qty: 0 })).toThrow();
    expect(() => cartItemSchema.parse({ sku: "PAN-01", qty: -1 })).toThrow();
  });
});

describe("generateOrderCode", () => {
  it("returns PED- + 8 alphanumeric characters", () => {
    const code = generateOrderCode();
    expect(code).toMatch(/^PED-[A-Z0-9]{8}$/);
  });

  it("produces no collisions in 1000 iterations", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 1000; i += 1) {
      seen.add(generateOrderCode());
    }
    expect(seen.size).toBe(1000);
  });
});

describe("calculateTotal", () => {
  it("returns null for an empty list", () => {
    expect(calculateTotal([])).toBeNull();
  });

  it("sums qty × unitPriceMinor", () => {
    expect(
      calculateTotal([
        { qty: 2, unitPriceMinor: 350 },
        { qty: 1, unitPriceMinor: 175 },
      ]),
    ).toBe(875);
  });
});

describe("signOrder", () => {
  it("HMAC-SHA256 matches the same key verification", () => {
    const secret = "b".repeat(64);
    const message = "PED-ABCD1234\nPAN-01 x 1\nTotal: USD 3.50";
    const timestamp = 1_700_000_100;
    const signed = signOrder(message, timestamp, secret);
    const expected = createHmac("sha256", secret)
      .update(`${timestamp}.${message}`, "utf8")
      .digest("hex");
    expect(signed.signature).toBe(expected);
    expect(signed.timestamp).toBe(timestamp);
  });

  it("throws an explicit error when secret is missing (no empty/default signature)", () => {
    expect(() => signOrder("PED-ABCD1234", 1_700_000_100, "")).toThrow(
      /non-empty secret/,
    );
    expect(() => signOrder("PED-ABCD1234", 1_700_000_100, "   ")).toThrow(
      /non-empty secret/,
    );
  });
});

describe("generateOrderMessage", () => {
  it("builds a fixed-format message", () => {
    const text = generateOrderMessage(
      [{ sku: "PAN-01", qty: 2 }],
      "PED-ABCD1234",
      7,
      "USD",
    );
    expect(text).toContain("PED-ABCD1234");
    expect(text).toContain("PAN-01 x 2");
    expect(text).toContain("Total: USD 7.00");
  });
});

describe("validatePhoneNumber", () => {
  it("accepts 8–15 digits with country code", () => {
    expect(validatePhoneNumber("593991234567")).toEqual({
      valid: true,
      digits: "593991234567",
    });
    expect(validatePhoneNumber("+593 99-123-4567")).toEqual({
      valid: true,
      digits: "593991234567",
    });
  });

  it("rejects too short, too long, and letters", () => {
    expect(validatePhoneNumber("1234567").valid).toBe(false);
    expect(validatePhoneNumber("1".repeat(16)).valid).toBe(false);
    expect(validatePhoneNumber("593abc991234").valid).toBe(false);
    const short = validatePhoneNumber("1234567");
    expect(short.valid).toBe(false);
    if (!short.valid) {
      expect(short.error).toBe(PHONE_VALIDATION_HINT);
    }
  });
});

describe("composeBuyerPhone", () => {
  it("exposes the checkout dial options", () => {
    expect(CHECKOUT_DIAL_OPTIONS.map((o) => o.label)).toEqual([
      "+593",
      "+34",
      "+57",
      "+51",
      "+58",
    ]);
  });

  it("joins dial + local into E.164 without +", () => {
    expect(composeBuyerPhone("593", "991234567")).toEqual({
      valid: true,
      digits: "593991234567",
    });
    expect(composeBuyerPhone("+34", "612 34 56 78")).toEqual({
      valid: true,
      digits: "34612345678",
    });
  });

  it("requires 8–15 local digits and a valid full length", () => {
    expect(composeBuyerPhone("593", "1234567").valid).toBe(false);
    expect(composeBuyerPhone("593", "1".repeat(16)).valid).toBe(false);
    expect(composeBuyerPhone("593", "99ab45678").valid).toBe(false);
    // Local length OK (13) but dial+local exceeds E.164 max 15
    expect(composeBuyerPhone("593", "1".repeat(13)).valid).toBe(false);
  });
});

describe("buildWhatsAppLink", () => {
  it("builds wa.me to the business number with encoded message and no PII", () => {
    const url = buildWhatsAppLink(
      "34912345678",
      "PED-ABCD1234",
      [{ sku: "PAN-01", qty: 2 }],
      7,
      "USD",
    );
    expect(url.startsWith("https://wa.me/34912345678?text=")).toBe(true);
    const text = decodeURIComponent(url.split("text=")[1]!);
    expect(text).toContain("Quiero hacer un pedido: PED-ABCD1234");
    expect(text).toContain("PAN-01 x 2");
    expect(text).toContain("Total: USD 7.00");
    expect(text).toContain("El total final lo confirma el negocio.");
    expect(text).not.toMatch(/593|tel|phone/i);
  });
});

describe("formatOrderPayload", () => {
  it("includes phone for Nicho A and null for Nicho B", () => {
    const withPhone = JSON.parse(
      formatOrderPayload({
        code: "PED-ABCD1234",
        items: [{ sku: "PAN-01", qty: 1 }],
        totalMajor: 3.5,
        phone: "+593 99 123 4567",
        channel: "telegram_ops",
      }),
    ) as { phone: string | null; channel: string };
    expect(withPhone.phone).toBe("593991234567");
    expect(withPhone.channel).toBe("telegram_ops");

    const without = JSON.parse(
      formatOrderPayload({
        code: "PED-ABCD1234",
        items: [{ sku: "PAN-01", qty: 1 }],
        totalMajor: 3.5,
        channel: "whatsapp_cloud",
      }),
    ) as { phone: string | null };
    expect(without.phone).toBeNull();
  });
});

describe("resolveOrderChannel", () => {
  it("falls back to telegram_ops with warning", () => {
    expect(resolveOrderChannel("whatsapp_cloud").channel).toBe(
      "whatsapp_cloud",
    );
    expect(resolveOrderChannel(undefined).channel).toBe("telegram_ops");
    expect(resolveOrderChannel("nope").warning).toContain("invalid");
  });
});

describe("validateBuyerName", () => {
  it("accepts a valid name", () => {
    expect(validateBuyerName("  Ana  Pérez ")).toEqual({
      valid: true,
      value: "Ana Pérez",
    });
  });

  it("rejects too short", () => {
    const r = validateBuyerName("A");
    expect(r.valid).toBe(false);
    if (!r.valid) expect(r.error).toBe(BUYER_NAME_HINT);
  });

  it("rejects HTML-like content", () => {
    expect(validateBuyerName("<b>Ana</b>").valid).toBe(false);
    expect(validateBuyerName("Ana<script>").valid).toBe(false);
  });
});

describe("validateDeliveryAddress", () => {
  it("accepts street and number", () => {
    expect(validateDeliveryAddress("Calle 10 N° 25-30")).toEqual({
      valid: true,
      value: "Calle 10 N° 25-30",
    });
  });

  it("rejects without a number or with HTML", () => {
    expect(validateDeliveryAddress("Solo calle").valid).toBe(false);
    expect(validateDeliveryAddress("<p>Calle 1</p>").valid).toBe(false);
    const short = validateDeliveryAddress("C 1");
    expect(short.valid).toBe(false);
    if (!short.valid) expect(short.error).toBe(DELIVERY_ADDRESS_HINT);
  });
});

describe("validateOrderFulfillment", () => {
  const both = ["pickup", "delivery"] as const;

  it("accepts pickup without address", () => {
    expect(
      validateOrderFulfillment({ method: "pickup", allowed: both }),
    ).toEqual({ valid: true, method: "pickup", address: null });
  });

  it("rejects delivery without address", () => {
    const r = validateOrderFulfillment({
      method: "delivery",
      address: "",
      allowed: both,
    });
    expect(r.valid).toBe(false);
  });

  it("rejects pickup with address", () => {
    const r = validateOrderFulfillment({
      method: "pickup",
      address: "Calle 1",
      allowed: both,
    });
    expect(r.valid).toBe(false);
  });

  it("rejects method not allowed by tenant", () => {
    expect(
      validateOrderFulfillment({
        method: "delivery",
        address: "Calle 10 25",
        allowed: ["pickup"],
      }).valid,
    ).toBe(false);
  });
});

describe("resolveFulfillmentMethods", () => {
  it("maps tenant settings to choices", () => {
    expect(resolveFulfillmentMethods("pickup").choices).toEqual(["pickup"]);
    expect(resolveFulfillmentMethods("delivery").choices).toEqual(["delivery"]);
    expect(resolveFulfillmentMethods("both").choices).toEqual([
      "pickup",
      "delivery",
    ]);
    expect(resolveFulfillmentMethods(undefined).tenant).toBe("both");
  });
});

describe("buildTelegramOpsCheckoutOrder", () => {
  const prices = { "PAN-01": 3.5 };
  const items = [{ sku: "PAN-01", qty: 2, options: { opcion: "Entera" } }];
  const base = {
    items,
    priceMajorBySku: prices,
    buyerName: "Ana Pérez",
    buyerPhone: "593991234567",
    nowMs: 1_700_000_000_000,
  };

  it("builds a valid pickup order with orientativeTotalMinor", () => {
    const r = buildTelegramOpsCheckoutOrder({
      ...base,
      fulfillmentMethod: "pickup",
      deliveryAddress: null,
      allowedFulfillment: ["pickup"],
      code: "PED-ABCD1234",
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.telegram.channel).toBe("telegram_ops");
    expect(r.telegram.code).toBe("PED-ABCD1234");
    expect(r.telegram.buyerName).toBe("Ana Pérez");
    expect(r.telegram.fulfillmentMethod).toBe("pickup");
    expect(r.telegram.orientativeTotalMinor).toBe(700);
    expect(r.telegram.items).toHaveLength(1);
    expect(r.storage.deliveryAddress).toBeNull();
    expect(r.storage.code).toBe(r.telegram.code);
  });

  it("keeps deliveryAddress on storage only — Telegram payload has none", () => {
    const r = buildTelegramOpsCheckoutOrder({
      ...base,
      fulfillmentMethod: "delivery",
      deliveryAddress: "Av. Amazonas 123",
      allowedFulfillment: ["delivery"],
      code: "PED-DELIV001",
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.storage.fulfillmentMethod).toBe("delivery");
    expect(r.storage.deliveryAddress).toBe("Av. Amazonas 123");
    expect(r.telegram).not.toHaveProperty("deliveryAddress");
    expect("deliveryAddress" in r.telegram).toBe(false);
    expect(r.telegram.code).toBe("PED-DELIV001");
    expect(r.telegram.buyerName).toBe("Ana Pérez");
  });

  it("supports both → chosen pickup or delivery", () => {
    const both = ["pickup", "delivery"] as const;
    const pick = buildTelegramOpsCheckoutOrder({
      ...base,
      fulfillmentMethod: "pickup",
      allowedFulfillment: [...both],
      code: "PED-BOTH0001",
    });
    const del = buildTelegramOpsCheckoutOrder({
      ...base,
      fulfillmentMethod: "delivery",
      deliveryAddress: "Calle 10 N45",
      allowedFulfillment: [...both],
      code: "PED-BOTH0002",
    });
    expect(pick.ok).toBe(true);
    expect(del.ok).toBe(true);
    if (pick.ok) {
      expect(pick.telegram).not.toHaveProperty("deliveryAddress");
    }
    if (del.ok) {
      expect(del.telegram).not.toHaveProperty("deliveryAddress");
      expect(del.storage.deliveryAddress).toBe("Calle 10 N45");
    }
  });

  it("rejects empty cart, short name, and bad phone", () => {
    expect(
      buildTelegramOpsCheckoutOrder({
        ...base,
        items: [],
        fulfillmentMethod: "pickup",
        allowedFulfillment: ["pickup"],
      }).ok,
    ).toBe(false);
    expect(
      buildTelegramOpsCheckoutOrder({
        ...base,
        buyerName: "A",
        fulfillmentMethod: "pickup",
        allowedFulfillment: ["pickup"],
      }).ok,
    ).toBe(false);
    expect(
      buildTelegramOpsCheckoutOrder({
        ...base,
        buyerPhone: "123",
        fulfillmentMethod: "pickup",
        allowedFulfillment: ["pickup"],
      }).ok,
    ).toBe(false);
  });

  it("rejects delivery without address", () => {
    const r = buildTelegramOpsCheckoutOrder({
      ...base,
      fulfillmentMethod: "delivery",
      deliveryAddress: "",
      allowedFulfillment: ["delivery"],
    });
    expect(r.ok).toBe(false);
  });

  it("keeps a single PED- when code is injected (double-submit)", () => {
    const a = buildTelegramOpsCheckoutOrder({
      ...base,
      fulfillmentMethod: "pickup",
      allowedFulfillment: ["pickup"],
      code: "PED-SAME0001",
    });
    const b = buildTelegramOpsCheckoutOrder({
      ...base,
      fulfillmentMethod: "pickup",
      allowedFulfillment: ["pickup"],
      code: "PED-SAME0001",
    });
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) {
      expect(a.telegram.code).toBe(b.telegram.code);
    }
  });
});

describe("generateAppointmentCode", () => {
  it("returns CIT- + 8 alphanumeric", () => {
    const code = generateAppointmentCode(() => 0);
    expect(code).toMatch(/^CIT-[A-Z0-9]{8}$/);
  });
});

describe("recalculateOrderTotalMinor (security)", () => {
  const catalog = [
    { sku: "PAN-01", price_minor: 350, available: true },
    { sku: "PAN-02", price_minor: 175, available: true },
  ];

  it("ignores client orientativeTotalMinor and uses catalog", () => {
    const items = [{ sku: "PAN-01", qty: 2 }];
    const server = recalculateOrderTotalMinor(items, catalog);
    expect(server.ok).toBe(true);
    if (!server.ok) return;
    expect(server.totalMinor).toBe(700);
    // Attacker sent 1 cent — server still 700
    expect(server.totalMinor).not.toBe(1);
  });

  it("rejects unknown sku and unavailable items", () => {
    expect(
      recalculateOrderTotalMinor([{ sku: "HACK-99", qty: 1 }], catalog).ok,
    ).toBe(false);
    expect(
      recalculateOrderTotalMinor(
        [{ sku: "PAN-01", qty: 1 }],
        [{ sku: "PAN-01", price_minor: 350, available: false }],
      ).ok,
    ).toBe(false);
  });
});
