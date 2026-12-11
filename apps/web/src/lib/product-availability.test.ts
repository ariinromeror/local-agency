import { describe, expect, it } from "vitest";
import { purchaseControl } from "./product-availability.js";

describe("purchaseControl", () => {
  it("con stock muestra el botón de compra y ninguna insignia", () => {
    expect(purchaseControl(true)).toEqual({
      showBuyButton: true,
      badge: null,
    });
  });

  it("agotado: sin botón de compra y con la insignia «Agotado»", () => {
    expect(purchaseControl(false)).toEqual({
      showBuyButton: false,
      badge: "Agotado",
    });
  });
});
