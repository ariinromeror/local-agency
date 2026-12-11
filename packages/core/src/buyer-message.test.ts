import { describe, expect, it } from "vitest";
import {
  buildBuyerMessage,
  buyerWhatsAppUrl,
  colorSizeLabel,
  orderOptionsLabel,
} from "./buyer-message.js";

const base = {
  buyerName: "Ana",
  storeName: "Horno  del Barrio",
  orderCode: "PED-AAAA0001",
  lines: [
    { qty: 2, name: "Pan de masa madre", options: { tamano: "grande" } },
    { qty: 1, name: "TOR-02" },
  ],
  totalMinor: 1900,
  currency: "USD",
};

describe("buildBuyerMessage", () => {
  it("arma el texto exacto para el comprador", () => {
    expect(buildBuyerMessage(base)).toBe(
      [
        "¡Hola Ana! Muchas gracias por comprar con nosotros en Horno del Barrio.",
        "",
        "Recibimos tu pedido PED-AAAA0001:",
        "• 2 × Pan de masa madre (grande)",
        "• 1 × TOR-02",
        "",
        "Total: USD 19.00",
        "",
        "En un momento te escribimos para coordinar el pago y la entrega. ¡Que lo disfrutes!",
      ].join("\n"),
    );
  });

  it("sin nombre de tienda dice «por tu compra»", () => {
    expect(buildBuyerMessage({ ...base, storeName: "" }).split("\n")[0]).toBe(
      "¡Hola Ana! Muchas gracias por tu compra.",
    );
  });

  it("una línea con options vacías no lleva paréntesis", () => {
    const text = buildBuyerMessage({
      ...base,
      lines: [{ qty: 3, name: "Pan", options: {} }],
    });
    expect(text).toContain("• 3 × Pan\n");
    expect(text).not.toContain("(");
  });
});

describe("buildBuyerMessage con dirección de entrega", () => {
  it("pide confirmar la dirección cuando hay domicilio", () => {
    const text = buildBuyerMessage({
      ...base,
      deliveryAddress: "Calle 5 y Av. Sol, casa 12",
    });
    expect(text).toContain(
      "Entrega a domicilio en: Calle 5 y Av. Sol, casa 12",
    );
    expect(text).toContain(
      "Si la dirección no es correcta, respóndenos con la correcta.",
    );
  });
  it("sin dirección (recogida) el mensaje no la menciona", () => {
    expect(buildBuyerMessage(base)).not.toContain("Entrega a domicilio");
    expect(buildBuyerMessage({ ...base, deliveryAddress: null })).not.toContain(
      "Entrega a domicilio",
    );
  });
});

describe("buyerWhatsAppUrl", () => {
  it("deja solo los dígitos del teléfono y codifica el texto", () => {
    expect(buyerWhatsAppUrl("+593 99 111 1111", "a b")).toBe(
      "https://wa.me/593991111111?text=a%20b",
    );
  });

  it("sin dígitos devuelve null", () => {
    expect(buyerWhatsAppUrl("", "x")).toBeNull();
    expect(buyerWhatsAppUrl("abc", "x")).toBeNull();
  });
});

describe("opciones con color y talla", () => {
  it("el mensaje al comprador dice «Negro · M»", () => {
    const text = buildBuyerMessage({
      ...base,
      lines: [
        { qty: 1, name: "Camisa", options: { color: "Negro", talla: "M" } },
      ],
    });
    expect(text).toContain("• 1 × Camisa (Negro · M)");
  });
  it("un pedido viejo { opcion } sigue diciendo «M»", () => {
    const text = buildBuyerMessage({
      ...base,
      lines: [{ qty: 1, name: "Camisa", options: { opcion: "M" } }],
    });
    expect(text).toContain("• 1 × Camisa (M)");
  });
});

describe("colorSizeLabel y orderOptionsLabel", () => {
  it("color y talla: «Negro · M»; solo uno de los dos, ese", () => {
    expect(colorSizeLabel({ talla: "M", color: "Negro" })).toBe("Negro · M");
    expect(colorSizeLabel({ color: "Negro" })).toBe("Negro");
    expect(colorSizeLabel({ talla: "M" })).toBe("M");
  });
  it("sin color ni talla no hay etiqueta de color", () => {
    expect(colorSizeLabel({ opcion: "M" })).toBeNull();
    expect(colorSizeLabel(undefined)).toBeNull();
  });
  it("orderOptionsLabel: lo de siempre cuando no hay color", () => {
    expect(orderOptionsLabel({ opcion: "M" })).toBe("M");
    expect(orderOptionsLabel({ a: "x", b: "y" })).toBe("x, y");
    expect(orderOptionsLabel({})).toBe("");
    expect(orderOptionsLabel(undefined)).toBe("");
  });
});
