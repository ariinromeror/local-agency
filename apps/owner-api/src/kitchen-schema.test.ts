import { describe, expect, it } from "vitest";
import { ApiError } from "./http.js";
import {
  parseCountInput,
  parsePurchasesInput,
  isUuid,
  parseDishInput,
  parseExpenseInput,
  parseIngredientInput,
  parseDayParam,
  parseMinInput,
  parseMonth,
  parsePurchaseInput,
  parseReservationInput,
  parseReservationStatus,
  parseSaleInput,
} from "./kitchen-schema.js";

const I1 = "11111111-1111-4111-8111-111111111111";
const I2 = "22222222-2222-4222-8222-222222222222";

function rejection(fn: () => unknown): ApiError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ApiError);
    return e as ApiError;
  }
  throw new Error("expected a rejection");
}

describe("parseIngredientInput", () => {
  it("trims the name and keeps unit and price", () => {
    expect(
      parseIngredientInput({ name: "  Harina ", unit: "kg", priceMinor: 120 }),
    ).toEqual({
      name: "Harina",
      unit: "kg",
      priceMinor: 120,
      yieldPct: 100,
      buyAt: null,
    });
  });

  it("accepts yield, where to buy and no price", () => {
    expect(
      parseIngredientInput({
        name: "Cebolla",
        unit: "kg",
        priceMinor: null,
        yieldPct: 70,
        buyAt: "  Mercado ",
      }),
    ).toEqual({
      name: "Cebolla",
      unit: "kg",
      priceMinor: null,
      yieldPct: 70,
      buyAt: "Mercado",
    });
    expect(
      parseIngredientInput({
        name: "Sal",
        unit: "kg",
        priceMinor: 1,
        buyAt: "  ",
      }).buyAt,
    ).toBeNull();
  });

  it("rejects a bad field with invalid_kitchen + field", () => {
    const cases: [unknown, string][] = [
      [{ name: "   ", unit: "kg", priceMinor: 1 }, "name"],
      [{ name: "x".repeat(81), unit: "kg", priceMinor: 1 }, "name"],
      [{ name: "Sal", unit: "g", priceMinor: 1 }, "unit"],
      [{ name: "Sal", unit: "kg", priceMinor: -1 }, "priceMinor"],
      [{ name: "Sal", unit: "kg", priceMinor: 1.5 }, "priceMinor"],
      [{ name: "Sal", unit: "kg", priceMinor: 100_000_001 }, "priceMinor"],
      [{ name: "Sal", unit: "kg", priceMinor: 1, yieldPct: 0 }, "yieldPct"],
      [{ name: "Sal", unit: "kg", priceMinor: 1, yieldPct: 101 }, "yieldPct"],
      [{ name: "Sal", unit: "kg", priceMinor: 1, yieldPct: 70.5 }, "yieldPct"],
      [
        { name: "Sal", unit: "kg", priceMinor: 1, buyAt: "x".repeat(41) },
        "buyAt",
      ],
      [{ name: "Sal", unit: "kg", priceMinor: 1, buyAt: 3 }, "buyAt"],
    ];
    for (const [body, field] of cases) {
      const err = rejection(() => parseIngredientInput(body));
      expect([err.code, err.status, err.field]).toEqual([
        "invalid_kitchen",
        400,
        field,
      ]);
    }
  });

  it("rejects a body that is not an object", () => {
    for (const body of [null, [], "x", 3]) {
      expect(rejection(() => parseIngredientInput(body)).code).toBe(
        "invalid_body",
      );
    }
  });
});

describe("parseCountInput / parsePurchasesInput", () => {
  const ING = "33333333-3333-4333-8333-333333333333";
  it("count: quantity 0 is allowed, lines 1–200", () => {
    expect(
      parseCountInput({ counts: [{ ingredientId: ING, quantity: 0 }] }),
    ).toEqual({ counts: [{ ingredientId: ING, quantity: 0 }] });
    expect(rejection(() => parseCountInput({ counts: [] })).field).toBe(
      "counts",
    );
    expect(
      rejection(() =>
        parseCountInput({ counts: [{ ingredientId: ING, quantity: -1 }] }),
      ).field,
    ).toBe("counts");
    expect(
      rejection(() =>
        parseCountInput({
          counts: Array.from({ length: 201 }, () => ({
            ingredientId: ING,
            quantity: 1,
          })),
        }),
      ).field,
    ).toBe("counts");
  });
  it("purchases: total may be null; 1–100 lines; quantity > 0", () => {
    expect(
      parsePurchasesInput({
        items: [
          { ingredientId: ING, quantity: 2, totalMinor: 500 },
          { ingredientId: ING, quantity: 1.5, totalMinor: null },
        ],
      }).items.map((i) => i.totalMinor),
    ).toEqual([500, null]);
    for (const items of [
      [],
      [{ ingredientId: ING, quantity: 0, totalMinor: 1 }],
      [{ ingredientId: "x", quantity: 1, totalMinor: 1 }],
      [{ ingredientId: ING, quantity: 1, totalMinor: -1 }],
      [{ ingredientId: ING, quantity: 1 }],
    ]) {
      expect(rejection(() => parsePurchasesInput({ items })).field).toBe(
        "items",
      );
    }
  });
});

describe("parseDishInput", () => {
  it("accepts lines with up to 3 decimals", () => {
    expect(
      parseDishInput({
        name: " Pizza ",
        salePriceMinor: 900,
        items: [
          { ingredientId: I1, quantity: 0.25 },
          { ingredientId: I2, quantity: 2 },
        ],
      }),
    ).toEqual({
      name: "Pizza",
      salePriceMinor: 900,
      items: [
        { ingredientId: I1, quantity: 0.25 },
        { ingredientId: I2, quantity: 2 },
      ],
    });
  });

  it("allows a dish with no lines yet", () => {
    expect(
      parseDishInput({ name: "Agua", salePriceMinor: 100, items: [] }).items,
    ).toEqual([]);
  });

  it("rejects bad lines on field items", () => {
    const bad: unknown[] = [
      "x",
      [{ ingredientId: "no", quantity: 1 }],
      [{ ingredientId: I1, quantity: 0 }],
      [{ ingredientId: I1, quantity: -1 }],
      [{ ingredientId: I1, quantity: 100_001 }],
      [{ ingredientId: I1, quantity: 0.0004 }],
      [{ ingredientId: I1, quantity: 0.0015 }],
      [
        { ingredientId: I1, quantity: 1 },
        { ingredientId: I1, quantity: 2 },
      ],
      Array.from({ length: 41 }, () => ({ ingredientId: I1, quantity: 1 })),
    ];
    for (const items of bad) {
      const err = rejection(() =>
        parseDishInput({ name: "Pizza", salePriceMinor: 900, items }),
      );
      expect([err.code, err.field]).toEqual(["invalid_kitchen", "items"]);
    }
  });

  it("rejects a bad sale price", () => {
    const err = rejection(() =>
      parseDishInput({ name: "Pizza", salePriceMinor: "9", items: [] }),
    );
    expect(err.field).toBe("salePriceMinor");
  });
});

describe("parseExpenseInput", () => {
  it("keeps the fields; an empty note becomes null", () => {
    expect(
      parseExpenseInput({
        kind: "nominas",
        amountMinor: 50000,
        spentOn: "2026-12-01",
        note: "  ",
      }),
    ).toEqual({
      kind: "nominas",
      amountMinor: 50000,
      spentOn: "2026-12-01",
      note: null,
    });
  });

  it("rejects a bad field", () => {
    const base = { kind: "luz", amountMinor: 100, spentOn: "2026-12-01" };
    const cases: [unknown, string][] = [
      [{ ...base, kind: "comida" }, "kind"],
      [{ ...base, amountMinor: 0 }, "amountMinor"],
      [{ ...base, amountMinor: 1_000_000_001 }, "amountMinor"],
      [{ ...base, spentOn: "2026-02-30" }, "spentOn"],
      [{ ...base, spentOn: "1/12/2026" }, "spentOn"],
      [{ ...base, note: "x".repeat(201) }, "note"],
      [{ ...base, note: 3 }, "note"],
    ];
    for (const [body, field] of cases) {
      expect(rejection(() => parseExpenseInput(body)).field).toBe(field);
    }
  });
});

describe("parseMonth", () => {
  // 2027-01-01 03:00 UTC = 2026-12-31 22:00 in Guayaquil (UTC-5).
  const NOW = Date.UTC(2027, 0, 1, 3, 0, 0);

  it("defaults to the current month in the business timezone", () => {
    expect(parseMonth(null, "America/Guayaquil", NOW)).toBe("2026-12");
    expect(parseMonth(null, "Europe/Madrid", NOW)).toBe("2027-01");
  });

  it("accepts YYYY-MM and rejects anything else", () => {
    expect(parseMonth("2026-02", "America/Guayaquil", NOW)).toBe("2026-02");
    for (const bad of ["2026-13", "2026-2", "2026-02-01", "", "1969-12"]) {
      const err = rejection(() => parseMonth(bad, "America/Guayaquil", NOW));
      expect([err.code, err.status]).toEqual(["invalid_month", 400]);
    }
  });
});

describe("isUuid", () => {
  it("only accepts a UUID", () => {
    expect(isUuid(I1)).toBe(true);
    expect(isUuid("abc")).toBe(false);
    expect(isUuid(`${I1}x`)).toBe(false);
  });
});

describe("reservations input", () => {
  const ok = {
    name: " Ana ",
    phone: "600 111 222",
    day: "2026-12-14",
    time: "21:00",
    people: 4,
    note: " ventana ",
  };

  it("trims, strips spaces from the phone and keeps the rest", () => {
    expect(parseReservationInput(ok)).toEqual({
      name: "Ana",
      phone: "600111222",
      day: "2026-12-14",
      time: "21:00",
      people: 4,
      note: "ventana",
    });
    expect(
      parseReservationInput({ ...ok, phone: "+34 600111222", note: "" }),
    ).toMatchObject({ phone: "+34600111222", note: null });
  });

  it.each([0, 51, 1.5, "4"])("people %j → 400 on people", (people) => {
    const e = rejection(() => parseReservationInput({ ...ok, people }));
    expect([e.code, e.status, e.field]).toEqual([
      "invalid_kitchen",
      400,
      "people",
    ]);
  });

  it.each(["9:5", "25:00", "21:60", "", 2100])(
    "time %j → 400 on time",
    (time) => {
      expect(
        rejection(() => parseReservationInput({ ...ok, time })).field,
      ).toBe("time");
    },
  );

  it("rejects a bad phone, day, name or long note", () => {
    expect(
      rejection(() => parseReservationInput({ ...ok, phone: "12" })).field,
    ).toBe("phone");
    expect(
      rejection(() => parseReservationInput({ ...ok, phone: "abc12345" }))
        .field,
    ).toBe("phone");
    expect(
      rejection(() => parseReservationInput({ ...ok, day: "2026-02-30" }))
        .field,
    ).toBe("day");
    expect(
      rejection(() => parseReservationInput({ ...ok, name: "  " })).field,
    ).toBe("name");
    expect(
      rejection(() => parseReservationInput({ ...ok, note: "x".repeat(201) }))
        .field,
    ).toBe("note");
  });

  it("status must be one of the four", () => {
    expect(parseReservationStatus({ status: "llego" })).toBe("llego");
    expect(
      rejection(() => parseReservationStatus({ status: "volando" })).field,
    ).toBe("status");
  });
});

describe("parseDayParam", () => {
  it("uses the business day when missing (23:30 UTC on 31 Dec is 1 Jan in Madrid)", () => {
    expect(
      parseDayParam(null, "Europe/Madrid", Date.UTC(2026, 11, 31, 23, 30)),
    ).toBe("2027-01-01");
  });
  it("accepts a real day and rejects the rest", () => {
    expect(parseDayParam("2026-12-14", "Europe/Madrid", 0)).toBe("2026-12-14");
    expect(
      rejection(() => parseDayParam("2026-13-01", "Europe/Madrid", 0)).code,
    ).toBe("invalid_day");
  });
});

describe("parsePurchaseInput", () => {
  it("keeps ingredient, quantity and total", () => {
    expect(
      parsePurchaseInput({
        ingredientId: I1.toUpperCase(),
        quantity: 5,
        totalMinor: 1000,
      }),
    ).toEqual({ ingredientId: I1, quantity: 5, totalMinor: 1000 });
  });
  it("rejects zero quantity, a negative total and a bad id", () => {
    expect(
      rejection(() =>
        parsePurchaseInput({ ingredientId: I1, quantity: 0, totalMinor: 1 }),
      ).field,
    ).toBe("quantity");
    expect(
      rejection(() =>
        parsePurchaseInput({ ingredientId: I1, quantity: 1, totalMinor: -1 }),
      ).field,
    ).toBe("totalMinor");
    expect(
      rejection(() =>
        parsePurchaseInput({ ingredientId: "x", quantity: 1, totalMinor: 1 }),
      ).field,
    ).toBe("ingredientId");
  });
});

describe("compra: precio por unidad demasiado alto", () => {
  it("cantidad mínima con un total enorme es 400 (no 500 en la base)", () => {
    expect(
      rejection(() =>
        parsePurchaseInput({
          ingredientId: I1,
          quantity: 0.001,
          totalMinor: 1_000_000,
        }),
      ).status,
    ).toBe(400);
    expect(
      rejection(() =>
        parsePurchasesInput({
          items: [{ ingredientId: I1, quantity: 0.001, totalMinor: 1_000_000 }],
        }),
      ).status,
    ).toBe(400);
  });
  it("el límite exacto pasa (precio por unidad de 100 000 000)", () => {
    expect(
      parsePurchaseInput({
        ingredientId: I1,
        quantity: 0.01,
        totalMinor: 1_000_000,
      }).quantity,
    ).toBe(0.01);
  });
  it("un total sin poner no se comprueba", () => {
    expect(
      parsePurchasesInput({
        items: [{ ingredientId: I1, quantity: 0.001, totalMinor: null }],
      }).items,
    ).toHaveLength(1);
  });
});

describe("parseSaleInput", () => {
  it("qty defaults to 1", () => {
    expect(parseSaleInput({ dishId: I1 })).toEqual({ dishId: I1, qty: 1 });
  });
  it("qty 0 or 101 is rejected", () => {
    expect(rejection(() => parseSaleInput({ dishId: I1, qty: 0 })).field).toBe(
      "qty",
    );
    expect(
      rejection(() => parseSaleInput({ dishId: I1, qty: 101 })).field,
    ).toBe("qty");
  });
});

describe("parseMinInput", () => {
  it("accepts a quantity or null to clear it", () => {
    expect(parseMinInput({ minQuantity: 0.5 })).toEqual({ minQuantity: 0.5 });
    expect(parseMinInput({ minQuantity: null })).toEqual({ minQuantity: null });
    expect(rejection(() => parseMinInput({ minQuantity: -1 })).field).toBe(
      "minQuantity",
    );
    expect(rejection(() => parseMinInput({})).field).toBe("minQuantity");
  });
});
