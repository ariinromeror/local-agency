import { describe, expect, it, vi } from "vitest";
import {
  agoText,
  confirmWhatsAppUrl,
  fulfillmentText,
  lineText,
  moneyText,
  openWhatsApp,
  shortText,
} from "./orders-view";
import type { OwnerOrder } from "./orders-types";

/** Fecha en la hora local del aparato (así las pruebas no dependen de la zona horaria). */
const local = (y: number, m: number, d: number, h = 0, min = 0, s = 0) =>
  new Date(y, m - 1, d, h, min, s);

function order(over: Partial<OwnerOrder> = {}): OwnerOrder {
  return {
    code: "PED-1A2B",
    status: "new",
    createdAt: local(2026, 11, 10, 10).toISOString(),
    confirmedAt: null,
    buyerName: "Ana",
    buyerPhone: "+593 99 123 4567",
    fulfillment: "pickup",
    deliveryAddress: null,
    totalMinor: 3800,
    lines: [
      {
        sku: "VR-M",
        name: "Vestido rojo",
        qty: 2,
        options: { talla: "M", color: "rojo" },
        unitPriceMinor: 1900,
      },
    ],
    ...over,
  };
}

describe("moneyText", () => {
  it("escribe moneda y dos decimales", () => {
    expect(moneyText(1900, "USD")).toBe("USD 19.00");
    expect(moneyText(5, "USD")).toBe("USD 0.05");
    expect(moneyText(0, "USD")).toBe("USD 0.00");
  });
});

const ZONE = "America/Guayaquil";

describe("agoText", () => {
  const now = local(2026, 11, 10, 12, 0, 0).getTime();
  const ago = (ms: number) => new Date(now - ms).toISOString();

  it("menos de 1 minuto", () => {
    expect(agoText(ago(30_000), now, ZONE)).toBe("hace un momento");
  });
  it("minutos", () => {
    expect(agoText(ago(5 * 60_000), now, ZONE)).toBe("hace 5 min");
  });
  it("horas", () => {
    expect(agoText(ago(3 * 3_600_000), now, ZONE)).toBe("hace 3 h");
  });
  it("más de 24 h: dd/mm hh:mm en la zona del negocio, no en la del aparato", () => {
    // 2026-11-10 02:00 UTC es el 9 a las 21:00 en Guayaquil y el 10 a las 03:00 en Madrid.
    const iso = "2026-11-10T02:00:00Z";
    const later = Date.parse("2026-11-12T12:00:00Z");
    expect(agoText(iso, later, "America/Guayaquil")).toBe("09/11 21:00");
    expect(agoText(iso, later, "Europe/Madrid")).toBe("10/11 03:00");
  });
  it("una fecha rara no rompe", () => {
    expect(agoText("no es fecha", now, ZONE)).toBe("");
  });
});

describe("fulfillmentText", () => {
  it("dice cómo se entrega", () => {
    expect(fulfillmentText("pickup")).toBe("Retira en tienda");
    expect(fulfillmentText("delivery")).toBe("Envío a domicilio");
  });
});

describe("lineText", () => {
  it("con opciones", () => {
    expect(
      lineText({
        qty: 2,
        name: "Vestido rojo",
        options: { talla: "M", color: "rojo" },
      }),
    ).toBe("2 × Vestido rojo (rojo · M)");
  });
  it("color y talla se leen «Negro · M»; un pedido viejo { opcion } sigue igual", () => {
    expect(
      lineText({
        qty: 1,
        name: "Camisa",
        options: { color: "Negro", talla: "M" },
      }),
    ).toBe("1 × Camisa (Negro · M)");
    expect(lineText({ qty: 1, name: "Camisa", options: { opcion: "M" } })).toBe(
      "1 × Camisa (M)",
    );
  });
  it("sin opciones no pone paréntesis ni undefined", () => {
    const text = lineText({ qty: 1, name: "Gorra", options: {} });
    expect(text).toBe("1 × Gorra");
    expect(text).not.toContain("undefined");
    expect(text).not.toContain("(");
  });
});

describe("shortText con color", () => {
  it("la variante «Negro|M» se lee «Negro · M»", () => {
    expect(
      shortText({
        sku: "C",
        name: "Camisa",
        qty: 2,
        stock: 1,
        option: "Negro|M",
      }),
    ).toBe("Camisa (Negro · M): pidieron 2, quedan 1");
  });
});

describe("shortText", () => {
  it("dice cuánto pidieron y cuánto queda", () => {
    expect(
      shortText({ sku: "VR-M", name: "Vestido rojo", qty: 3, stock: 1 }),
    ).toBe("Vestido rojo: pidieron 3, quedan 1");
  });
  it("con talla la nombra; sin talla en un producto por talla lo dice", () => {
    expect(
      shortText({ sku: "C", name: "Camiseta", qty: 2, stock: 1, option: "M" }),
    ).toBe("Camiseta (M): pidieron 2, quedan 1");
    expect(
      shortText({ sku: "C", name: "Camiseta", qty: 1, stock: 0, option: "" }),
    ).toBe("Camiseta (sin opción): pidieron 1, quedan 0");
  });
});

describe("confirmWhatsAppUrl", () => {
  const store = { name: "Tienda Luna", currency: "USD" };

  it("arma el enlace con el teléfono en dígitos y el mensaje", () => {
    const url = confirmWhatsAppUrl(order(), store);
    expect(url).not.toBeNull();
    expect(url).toContain("https://wa.me/593991234567?text=");
    const text = decodeURIComponent(url!.split("?text=")[1]!);
    expect(text).toContain("Ana");
    expect(text).toContain("Tienda Luna");
    expect(text).toContain("PED-1A2B");
    expect(text).toContain("2 × Vestido rojo (rojo · M)");
    expect(text).toContain("USD 38.00");
  });
  it("en un pedido a domicilio el mensaje lleva la dirección para confirmarla", () => {
    const o = order({
      fulfillment: "delivery",
      deliveryAddress: "Calle 5, casa 12",
    });
    const text = decodeURIComponent(
      confirmWhatsAppUrl(o, store)!.split("?text=")[1]!,
    );
    expect(text).toContain("Calle 5, casa 12");
  });
  it("una línea sin nombre usa el SKU y nunca dice undefined", () => {
    const o = order({
      lines: [
        {
          sku: "OLD-7",
          name: "OLD-7",
          qty: 1,
          options: {},
          unitPriceMinor: 900,
        },
      ],
    });
    const url = confirmWhatsAppUrl(o, store)!;
    const text = decodeURIComponent(url.split("?text=")[1]!);
    expect(text).toContain("1 × OLD-7");
    expect(url).not.toContain("undefined");
    expect(text).not.toContain("undefined");
  });
  it("una línea con name realmente vacío tampoco da undefined", () => {
    const o = order({
      lines: [
        {
          sku: "OLD-7",
          name: undefined as unknown as string,
          qty: 1,
          options: undefined as unknown as Record<string, string>,
          unitPriceMinor: 900,
        },
      ],
    });
    const url = confirmWhatsAppUrl(o, store)!;
    expect(decodeURIComponent(url)).not.toContain("undefined");
    expect(decodeURIComponent(url)).toContain("1 × OLD-7");
  });
  it("sin teléfono da null", () => {
    expect(confirmWhatsAppUrl(order({ buyerPhone: "" }), store)).toBeNull();
    expect(
      confirmWhatsAppUrl(order({ buyerPhone: "sin números" }), store),
    ).toBeNull();
  });
});

describe("openWhatsApp", () => {
  it("true si se abrió la ventana", () => {
    const open = vi.fn(() => ({}) as Window);
    expect(openWhatsApp("https://wa.me/1", open)).toBe(true);
    expect(open).toHaveBeenCalledWith("https://wa.me/1");
  });
  it("false si el navegador la bloqueó (null)", () => {
    expect(openWhatsApp("https://wa.me/1", () => null)).toBe(false);
  });
});
