import { describe, expect, it } from "vitest";
import {
  PRODUCT_LIMITS,
  checkProductInput,
  SIZE_CHOICES,
  isSkuShape,
  legacySizes,
  sizesToOptions,
  optionValues,
  optionsFromText,
  optionsToText,
  parseOptionStockText,
  priceToMinor,
  tidyCategory,
  COLOR_LIMITS,
  variantKey,
  variantKeys,
} from "./product-input.js";

const PHOTO =
  "https://proj.supabase.co/storage/v1/object/public/catalog-photos/t1/a.jpg";

const GOOD = {
  name: "  Pan de yuca ",
  priceMinor: 250,
  category: "Pan",
  description: "Recién hecho",
  options: { tamaño: ["chico", " grande ", ""] },
  imageUrls: [PHOTO],
  active: true,
  stock: 10,
  expectedUpdatedAt: "2026-11-10T22:16:32.123456+00:00",
};

function bad(raw: unknown) {
  const out = checkProductInput(raw);
  if (out.ok) throw new Error("expected a rejection");
  return out;
}

function good(raw: unknown) {
  const out = checkProductInput(raw);
  if (!out.ok) throw new Error(`expected ok, got ${JSON.stringify(out)}`);
  return out.value;
}

function fieldOf(raw: unknown): string | undefined {
  const out = bad(raw);
  return out.code === "invalid_product" ? out.field : undefined;
}

describe("checkProductInput", () => {
  it("accepts a good product and tidies the text", () => {
    expect(good(GOOD)).toEqual({
      name: "Pan de yuca",
      priceMinor: 250,
      salePriceMinor: null,
      lowStockAlert: null,
      category: "Pan",
      description: "Recién hecho",
      options: { tamaño: ["chico", "grande"] },
      imageUrls: [PHOTO],
      imageColors: {},
      active: true,
      stock: 10,
      expectedUpdatedAt: "2026-11-10T22:16:32.123456+00:00",
    });
  });

  it("keeps the updated_at text exactly as it came (microseconds)", () => {
    expect(good(GOOD).expectedUpdatedAt).toBe(
      "2026-11-10T22:16:32.123456+00:00",
    );
  });

  it("has the limits of the spec", () => {
    expect(PRODUCT_LIMITS).toEqual({
      nameMax: 120,
      categoryMax: 40,
      photosMax: 6,
      optionStockMax: 1_000_000,
    });
  });

  it("empty name → field name; so does a name over 120", () => {
    for (const name of ["", "   ", "x".repeat(121), undefined, 5]) {
      expect(bad({ ...GOOD, name })).toEqual({
        ok: false,
        code: "invalid_product",
        field: "name",
      });
    }
  });

  it("price 0, negative, decimal or text → field price", () => {
    for (const priceMinor of [0, -5, 1.5, "250", null, undefined]) {
      expect(fieldOf({ ...GOOD, priceMinor })).toBe("price");
    }
  });

  it("sale price: absent or null becomes null; a lower whole number is kept", () => {
    expect(good(GOOD).salePriceMinor).toBeNull();
    expect(good({ ...GOOD, salePriceMinor: null }).salePriceMinor).toBeNull();
    expect(good({ ...GOOD, salePriceMinor: 200 }).salePriceMinor).toBe(200);
  });

  it("sale price equal to or above the price, zero, decimal or text → field sale_price", () => {
    for (const salePriceMinor of [250, 300, 0, -1, 1.5, "100"]) {
      expect(fieldOf({ ...GOOD, salePriceMinor })).toBe("sale_price");
    }
  });

  it("low stock alert: absent or null becomes null; a whole number from 1 is kept", () => {
    expect(good(GOOD).lowStockAlert).toBeNull();
    expect(good({ ...GOOD, lowStockAlert: null }).lowStockAlert).toBeNull();
    expect(good({ ...GOOD, lowStockAlert: 3 }).lowStockAlert).toBe(3);
  });

  it("low stock alert of zero, negative, decimal, text or too big → field low_stock", () => {
    for (const lowStockAlert of [0, -1, 2.5, "3", 1_000_001]) {
      expect(fieldOf({ ...GOOD, lowStockAlert })).toBe("low_stock");
    }
  });

  it("a price or a quantity the database cannot store is a rejection for that field", () => {
    const INT4_MAX = 2_147_483_647;
    expect(good({ ...GOOD, priceMinor: INT4_MAX }).priceMinor).toBe(INT4_MAX);
    expect(good({ ...GOOD, stock: INT4_MAX }).stock).toBe(INT4_MAX);
    expect(fieldOf({ ...GOOD, priceMinor: INT4_MAX + 1 })).toBe("price");
    expect(fieldOf({ ...GOOD, priceMinor: 1e15 })).toBe("price");
    expect(fieldOf({ ...GOOD, stock: INT4_MAX + 1 })).toBe("stock");
    expect(fieldOf({ ...GOOD, stock: 1e15 })).toBe("stock");
  });

  it("accepts a free category and tidies its spaces", () => {
    expect(good({ ...GOOD, category: "  Bebidas   frías " }).category).toBe(
      "Bebidas frías",
    );
    expect(good({ ...GOOD, category: "Gorras" }).category).toBe("Gorras");
  });

  it("rejects an empty, missing or too long category", () => {
    for (const category of ["", "   ", "a".repeat(41), undefined, 5]) {
      expect(bad({ ...GOOD, category })).toEqual({
        ok: false,
        code: "invalid_product",
        field: "category",
      });
    }
    expect(good({ ...GOOD, category: "a".repeat(40) }).category).toHaveLength(
      40,
    );
  });

  it("takes imageUrls in order without blanks or repeats", () => {
    expect(
      good({ ...GOOD, imageUrls: ["a", " ", "a", "b"] }).imageUrls,
    ).toEqual(["a", "b"]);
  });

  it("still takes the old single imageUrl", () => {
    const { imageUrls: _unused, ...rest } = GOOD;
    expect(good({ ...rest, imageUrl: " a " }).imageUrls).toEqual(["a"]);
  });

  it("no photo → field photo; 7 photos → field photo_count; 6 are fine", () => {
    for (const imageUrls of [[], [" "], [""]]) {
      expect(fieldOf({ ...GOOD, imageUrls })).toBe("photo");
    }
    const { imageUrls: _unused, ...rest } = GOOD;
    expect(fieldOf(rest)).toBe("photo");
    const seven = ["a", "b", "c", "d", "e", "f", "g"];
    expect(fieldOf({ ...GOOD, imageUrls: seven })).toBe("photo_count");
    expect(
      good({ ...GOOD, imageUrls: seven.slice(0, 6) }).imageUrls,
    ).toHaveLength(6);
  });

  it("imageUrls that is not a list of texts → invalid_body", () => {
    for (const imageUrls of ["a", { 0: "a" }, [1], ["a", null]]) {
      expect(bad({ ...GOOD, imageUrls })).toEqual({
        ok: false,
        code: "invalid_body",
      });
    }
  });

  it("negative or decimal stock → field stock; absent stays undefined, null stays null", () => {
    expect(fieldOf({ ...GOOD, stock: -1 })).toBe("stock");
    expect(fieldOf({ ...GOOD, stock: 1.5 })).toBe("stock");
    const { stock: _stock, ...withoutStock } = GOOD;
    expect(good(withoutStock).stock).toBeUndefined();
    expect(good({ ...GOOD, stock: null }).stock).toBeNull();
    expect(good({ ...GOOD, stock: 0 }).stock).toBe(0);
  });

  it("checks the fields in order: name, price, category, photo, stock", () => {
    expect(fieldOf({ name: "", priceMinor: 0, category: "", stock: -1 })).toBe(
      "name",
    );
    expect(fieldOf({ ...GOOD, priceMinor: 0, category: "", stock: -1 })).toBe(
      "price",
    );
    expect(fieldOf({ ...GOOD, category: "", imageUrls: [], stock: -1 })).toBe(
      "category",
    );
    expect(fieldOf({ ...GOOD, imageUrls: [], stock: -1 })).toBe("photo");
  });

  it("ignores tenant_id and any other key it does not know", () => {
    const out = good({
      ...GOOD,
      tenant_id: "otro",
      tenantId: "otro",
      sku: "PAN-001",
      extra: 1,
    });
    expect(out).not.toHaveProperty("tenant_id");
    expect(out).not.toHaveProperty("tenantId");
    expect(out).not.toHaveProperty("extra");
    expect(out.sku).toBe("PAN-001");
  });

  it("a SKU written in lower case is saved in upper case", () => {
    expect(good({ ...GOOD, sku: "bor-001" }).sku).toBe("BOR-001");
    expect(good({ ...GOOD, sku: "Ropa.7_a" }).sku).toBe("ROPA.7_A");
  });

  it("not an object, bad options, non-text description or a bad SKU → invalid_body", () => {
    for (const raw of [
      null,
      "x",
      3,
      [],
      { ...GOOD, options: [1] },
      { ...GOOD, options: { a: "x" } },
      { ...GOOD, description: 5 },
      { ...GOOD, active: "yes" },
      { ...GOOD, sku: "a b" },
      { ...GOOD, expectedUpdatedAt: "ayer" },
    ]) {
      expect(bad(raw)).toEqual({ ok: false, code: "invalid_body" });
    }
  });

  it("description and active default to empty and true; no sku and no expectedUpdatedAt are fine", () => {
    const out = good({
      name: "A",
      priceMinor: 1,
      category: "Otros",
      imageUrls: ["https://x/y.jpg"],
    });
    expect(out).toMatchObject({ description: "", options: {}, active: true });
    expect(out.sku).toBeUndefined();
    expect(out.expectedUpdatedAt).toBeNull();
  });
});

describe("isSkuShape", () => {
  it("accepts letters, digits, dot, underscore and dash up to 40", () => {
    expect(isSkuShape("ROPA-001")).toBe(true);
    expect(isSkuShape("a b")).toBe(false);
    expect(isSkuShape("x".repeat(41))).toBe(false);
  });
});

describe("tidyCategory", () => {
  it("joins a category to the one already known, ignoring case and accents", () => {
    expect(tidyCategory("ropa", ["Ropa"])).toBe("Ropa");
    expect(tidyCategory(" Rópa ", ["Ropa"])).toBe("Ropa");
  });
  it("keeps a new category as written, with single spaces", () => {
    expect(tidyCategory("Gorras", ["Ropa"])).toBe("Gorras");
    expect(tidyCategory("  dos   espacios ", [])).toBe("dos espacios");
  });
});

describe("optionStock", () => {
  const SIZES = { ...GOOD, options: { Opciones: ["S", "M"] } };

  it("accepts optionStock whose keys are the option values", () => {
    expect(good({ ...SIZES, optionStock: { S: 3, M: 0 } }).optionStock).toEqual(
      { S: 3, M: 0 },
    );
  });

  it("leaves optionStock out when it is not sent", () => {
    expect("optionStock" in good(SIZES)).toBe(false);
  });

  it("rejects optionStock that does not match the options", () => {
    expect(fieldOf({ ...SIZES, optionStock: { S: 1 } })).toBe("option_stock");
    expect(fieldOf({ ...SIZES, optionStock: { S: 1, M: 1, L: 1 } })).toBe(
      "option_stock",
    );
    expect(fieldOf({ ...GOOD, options: {}, optionStock: { S: 1 } })).toBe(
      "option_stock",
    );
    expect(fieldOf({ ...GOOD, options: {}, optionStock: {} })).toBe(
      "option_stock",
    );
  });

  it("rejects negative, decimal or too big amounts", () => {
    expect(fieldOf({ ...SIZES, optionStock: { S: -1, M: 1 } })).toBe(
      "option_stock",
    );
    expect(fieldOf({ ...SIZES, optionStock: { S: 1.5, M: 1 } })).toBe(
      "option_stock",
    );
    expect(
      fieldOf({
        ...SIZES,
        optionStock: { S: PRODUCT_LIMITS.optionStockMax + 1, M: 1 },
      }),
    ).toBe("option_stock");
    expect(fieldOf({ ...SIZES, optionStock: { S: "3", M: 1 } })).toBe(
      "option_stock",
    );
  });

  it("a map that is not an object is a bad body", () => {
    expect(bad({ ...SIZES, optionStock: [1, 2] }).code).toBe("invalid_body");
    expect(bad({ ...SIZES, optionStock: "S:1" }).code).toBe("invalid_body");
  });

  it("optionStock null needs stock", () => {
    const { stock: _drop, ...noStock } = SIZES;
    expect(fieldOf({ ...noStock, optionStock: null })).toBe("stock");
    expect(good({ ...noStock, optionStock: null, stock: null })).toMatchObject({
      optionStock: null,
      stock: null,
    });
    expect(good({ ...SIZES, optionStock: null })).toMatchObject({
      optionStock: null,
      stock: 10,
    });
  });

  it("optionValues keeps order and drops repeats", () => {
    expect(optionValues({ Opciones: ["S", "M", "S"] })).toEqual(["S", "M"]);
    expect(optionValues({})).toEqual([]);
  });
});

describe("parseOptionStockText", () => {
  const SML = ["S", "M", "L"];

  it("empty means no control", () => {
    expect(parseOptionStockText("  ", SML)).toEqual({ ok: true, kind: "none" });
  });

  it("a single number is the total", () => {
    expect(parseOptionStockText(" 12 ", SML)).toEqual({
      ok: true,
      kind: "total",
      stock: 12,
    });
    expect(parseOptionStockText("-3", SML)).toEqual({
      ok: false,
      reason: "bad_number",
    });
  });

  it("pairs are amounts by option, matched without case", () => {
    expect(parseOptionStockText("S:3, M:2, L:0", SML)).toEqual({
      ok: true,
      kind: "by_option",
      optionStock: { S: 3, M: 2, L: 0 },
    });
    expect(parseOptionStockText("s: 3, m :2, l:0", SML)).toEqual({
      ok: true,
      kind: "by_option",
      optionStock: { S: 3, M: 2, L: 0 },
    });
  });

  it("marks the row errors", () => {
    expect(parseOptionStockText("S:3, S:1, M:1, L:1", SML)).toEqual({
      ok: false,
      reason: "repeated_option",
    });
    for (const text of ["S:1.5, M:1, L:1", "S:-1, M:1, L:1", "S:x, M:1, L:1"]) {
      expect(parseOptionStockText(text, SML)).toEqual({
        ok: false,
        reason: "bad_number",
      });
    }
    expect(parseOptionStockText("XL:1, S:1, M:1, L:1", SML)).toEqual({
      ok: false,
      reason: "unknown_option",
    });
    expect(parseOptionStockText("S:3", ["S", "M"])).toEqual({
      ok: false,
      reason: "missing_option",
    });
  });
});

describe("priceToMinor", () => {
  it.each([
    ["3,50", 350],
    ["3.50", 350],
    ["$ 3,50", 350],
    ["1.234,50", 123450],
    ["1,234.50", 123450],
    ["12", 1200],
    ["0.1", 10],
  ])("convierte %s a %i centavos", (text, minor) => {
    expect(priceToMinor(text)).toBe(minor);
  });
  it.each(["", "abc", "-2", "3,5,5", "1.2.3"])(
    "devuelve null si %j no es un precio",
    (text) => {
      expect(priceToMinor(text)).toBeNull();
    },
  );
});

describe("options", () => {
  it("separa por comas y quita vacíos", () => {
    expect(optionsFromText("S, M , ,L")).toEqual({ Opciones: ["S", "M", "L"] });
    expect(optionsFromText("  ")).toEqual({});
  });
  it("muestra todas las listas como un solo texto", () => {
    expect(optionsToText({ Tallas: ["S", "M"], Color: ["Rojo"] })).toBe(
      "S, M, Rojo",
    );
  });
});

describe("tallas con casillas", () => {
  it("las tallas fijas van en orden", () => {
    expect([...SIZE_CHOICES]).toEqual(["XS", "S", "M", "L", "XL", "XXL"]);
  });
  it("legacySizes devuelve las tallas que no están en la lista fija", () => {
    expect(legacySizes({ Opciones: ["S", "Única", "M", "38"] })).toEqual([
      "Única",
      "38",
    ]);
    expect(legacySizes({})).toEqual([]);
  });
  it("sizesToOptions ordena las fijas y deja las viejas al final", () => {
    expect(sizesToOptions(["L", "Única", "S"])).toEqual({
      Opciones: ["S", "L", "Única"],
    });
    expect(sizesToOptions([])).toEqual({});
  });
});

describe("colores", () => {
  const PHOTO_B = `${PHOTO}b`;
  const withColors = (extra: Record<string, unknown>) => ({
    ...GOOD,
    options: { Opciones: ["S", "M"], Colores: ["Negro", "Rojo"] },
    stock: undefined,
    ...extra,
  });

  it("COLOR_LIMITS fija 10 colores de hasta 20 letras", () => {
    expect(COLOR_LIMITS).toEqual({ max: 10, nameMax: 20 });
  });

  it("variantKey une color y talla con «|»", () => {
    expect(variantKey("Negro", "S")).toBe("Negro|S");
    expect(variantKey("Negro", null)).toBe("Negro");
    expect(variantKey(null, "S")).toBe("S");
    expect(variantKey(null, null)).toBe("");
  });

  it("variantKeys combina colores por tallas, en ese orden", () => {
    expect(
      variantKeys({ Opciones: ["S", "M"], Colores: ["Negro", "Rojo"] }),
    ).toEqual(["Negro|S", "Negro|M", "Rojo|S", "Rojo|M"]);
  });

  it("variantKeys con solo colores o solo tallas", () => {
    expect(variantKeys({ Colores: ["Negro"] })).toEqual(["Negro"]);
    expect(variantKeys({ Opciones: ["S"] })).toEqual(["S"]);
    expect(variantKeys({})).toEqual([]);
  });

  it("un producto viejo con tallas y cantidades sigue pasando", () => {
    const v = good({
      ...GOOD,
      options: { Opciones: ["S"] },
      optionStock: { S: 1 },
    });
    expect(v.optionStock).toEqual({ S: 1 });
    expect(v.imageColors).toEqual({});
  });

  it("acepta cantidades por color y talla", () => {
    const stock = { "Negro|S": 3, "Negro|M": 2, "Rojo|S": 0, "Rojo|M": 1 };
    expect(good(withColors({ optionStock: stock })).optionStock).toEqual(stock);
  });

  it("acepta cantidades por color cuando no hay tallas", () => {
    const v = good({
      ...GOOD,
      options: { Colores: ["Negro", "Rojo"] },
      stock: undefined,
      optionStock: { Negro: 3, Rojo: 1 },
    });
    expect(v.optionStock).toEqual({ Negro: 3, Rojo: 1 });
  });

  it("rechaza una clave de más o de menos en optionStock", () => {
    const full = { "Negro|S": 1, "Negro|M": 1, "Rojo|S": 1, "Rojo|M": 1 };
    expect(
      fieldOf(withColors({ optionStock: { ...full, "Verde|S": 1 } })),
    ).toBe("option_stock");
    const { "Rojo|M": _omit, ...short } = full;
    expect(fieldOf(withColors({ optionStock: short }))).toBe("option_stock");
    expect(fieldOf(withColors({ optionStock: { S: 1, M: 1 } }))).toBe(
      "option_stock",
    );
  });

  it("rechaza más de 10 colores", () => {
    const colores = Array.from({ length: 11 }, (_, i) => `C${i}`);
    expect(fieldOf(withColors({ options: { Colores: colores } }))).toBe(
      "color",
    );
    const diez = colores.slice(0, 10);
    expect(good(withColors({ options: { Colores: diez } })).options).toEqual({
      Colores: diez,
    });
  });

  it("rechaza un color con «|» o de más de 20 letras", () => {
    expect(fieldOf(withColors({ options: { Colores: ["Az|ul"] } }))).toBe(
      "color",
    );
    expect(
      fieldOf(withColors({ options: { Colores: ["a".repeat(21)] } })),
    ).toBe("color");
    expect(
      good(withColors({ options: { Colores: ["a".repeat(20)] } })).options,
    ).toEqual({ Colores: ["a".repeat(20)] });
  });

  it("rechaza colores repetidos sin importar mayúsculas ni tildes", () => {
    expect(
      fieldOf(withColors({ options: { Colores: ["negro", "Negro"] } })),
    ).toBe("color");
    expect(
      fieldOf(withColors({ options: { Colores: ["Azúl", "azul"] } })),
    ).toBe("color");
  });

  it("una talla con «|» no se acepta", () => {
    expect(
      bad(withColors({ options: { Opciones: ["S|M"], Colores: ["Negro"] } }))
        .code,
    ).toBe("invalid_body");
  });

  it("guarda la foto de cada color", () => {
    const v = good(
      withColors({
        imageUrls: [PHOTO, PHOTO_B],
        imageColors: { [PHOTO_B]: "Rojo" },
      }),
    );
    expect(v.imageColors).toEqual({ [PHOTO_B]: "Rojo" });
  });

  it("rechaza una foto de color que no está en imageUrls", () => {
    expect(
      bad(withColors({ imageColors: { "https://otra.com/x.jpg": "Negro" } }))
        .code,
    ).toBe("invalid_body");
  });

  it("rechaza una foto asignada a un color que no existe", () => {
    expect(bad(withColors({ imageColors: { [PHOTO]: "Verde" } })).code).toBe(
      "invalid_body",
    );
  });

  it("rechaza imageColors que no es un objeto de textos", () => {
    expect(bad(withColors({ imageColors: [PHOTO] })).code).toBe("invalid_body");
    expect(bad(withColors({ imageColors: { [PHOTO]: 3 } })).code).toBe(
      "invalid_body",
    );
  });

  it("legacySizes no cuenta los colores como tallas viejas", () => {
    expect(
      legacySizes({ Opciones: ["S", "Única"], Colores: ["Negro"] }),
    ).toEqual(["Única"]);
  });
});

describe("tallas propias en checkProductInput", () => {
  it("rechaza 21 tallas y una de 13 letras con el campo size", () => {
    const many = Array.from({ length: 21 }, (_, i) => String(i + 1));
    expect(fieldOf({ ...GOOD, options: { Opciones: many } })).toBe("size");
    expect(fieldOf({ ...GOOD, options: { Opciones: ["a".repeat(13)] } })).toBe(
      "size",
    );
  });
  it("rechaza tallas repetidas sin distinguir mayúsculas", () => {
    expect(fieldOf({ ...GOOD, options: { Opciones: ["M", "m"] } })).toBe(
      "size",
    );
  });
  it("acepta 20 tallas y las tallas viejas", () => {
    const twenty = Array.from({ length: 20 }, (_, i) => String(i + 35));
    expect(good({ ...GOOD, options: { Opciones: twenty } }).options).toEqual({
      Opciones: twenty,
    });
    expect(
      good({ ...GOOD, options: { Opciones: ["Única", "38"] } }).options,
    ).toEqual({ Opciones: ["Única", "38"] });
  });
  it("sizesToOptions ordena fijas, números y el resto", () => {
    expect(sizesToOptions(["Única", "42", "L", "36"])).toEqual({
      Opciones: ["L", "36", "42", "Única"],
    });
  });
});
