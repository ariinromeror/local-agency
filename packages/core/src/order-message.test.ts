import { describe, expect, it } from "vitest";
import { buildWhatsAppLink, cartItemSchema } from "./order-message.js";

describe("pedido con color y talla", () => {
  it("el carrito acepta { color, talla } y no cambia lo guardado", () => {
    const item = cartItemSchema.parse({
      sku: "ropa-001",
      qty: 1,
      options: { color: "Negro", talla: "M" },
    });
    expect(item.options).toEqual({ color: "Negro", talla: "M" });
  });
  it("un producto viejo { opcion } sigue valiendo", () => {
    expect(
      cartItemSchema.parse({ sku: "PAN-01", qty: 1, options: { opcion: "M" } })
        .options,
    ).toEqual({ opcion: "M" });
  });
  it("el mensaje de WhatsApp dice «Negro · M»; el viejo, como antes", () => {
    const url = buildWhatsAppLink(
      "593987654321",
      "PED-AAAA0001",
      [
        { sku: "ROPA-001", qty: 1, options: { color: "Negro", talla: "M" } },
        { sku: "PAN-01", qty: 2, options: { opcion: "grande" } },
      ],
      30,
    );
    const text = decodeURIComponent(url.split("text=")[1] ?? "");
    expect(text).toContain("ROPA-001 x 1 (Negro · M)");
    expect(text).toContain("PAN-01 x 2 (opcion: grande)");
  });
});
