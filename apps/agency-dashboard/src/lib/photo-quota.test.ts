import { describe, expect, it } from "vitest";
import { parseQuota, photoQuotaText } from "./photo-quota";

describe("photoQuotaText", () => {
  it("cuántas fotos lleva del tope", () => {
    expect(photoQuotaText(340, 1400)).toBe("340 de 1400 fotos usadas");
  });
  it("con una sola foto usada", () => {
    expect(photoQuotaText(1, 300)).toBe("1 de 300 fotos usadas");
  });
  it("sin fotos", () => {
    expect(photoQuotaText(0, 300)).toBe("0 de 300 fotos usadas");
  });
});

describe("parseQuota", () => {
  it.each([
    ["1400", 1400],
    [" 300 ", 300],
    ["0", 0],
    ["5000", 5000],
  ])("«%s» es un tope válido (%s)", (text, value) => {
    expect(parseQuota(text, 0)).toEqual({ ok: true, value });
  });

  it.each(["", "abc", "12,5", "-1", "5001", "1e3", "99999999999"])(
    "«%s» no es un entero de 0 a 5000",
    (text) => {
      const r = parseQuota(text, 0);
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.message).toBe("Tope de fotos: un número entero de 0 a 5000.");
      }
    },
  );

  it("menor que las fotos ya usadas no se acepta y dice cuántas tiene", () => {
    const r = parseQuota("100", 340);
    expect(r).toEqual({
      ok: false,
      message: "Ya tiene 340 fotos: el tope no puede ser menor.",
    });
  });

  it("igual a las fotos usadas sí se acepta", () => {
    expect(parseQuota("340", 340)).toEqual({ ok: true, value: 340 });
  });

  it("con una sola foto usada habla en singular", () => {
    expect(parseQuota("0", 1)).toEqual({
      ok: false,
      message: "Ya tiene 1 foto: el tope no puede ser menor.",
    });
  });
});
