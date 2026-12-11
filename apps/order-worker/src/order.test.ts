import { describe, expect, it } from "vitest";
import {
  resolveStoreCurrency,
  buildOrderLines,
  formatTelegramMessage as formatAlert,
  recalculateTotalMinor,
  validateOrderShape,
  liveToRows,
  type CatalogRow,
} from "./order.js";

const rows: CatalogRow[] = [
  { sku: "PAN-01", priceMinor: 350, available: true },
  { sku: "TOR-02", priceMinor: 1200, available: true },
];

function validOrder(overrides: Record<string, unknown> = {}) {
  return {
    channel: "telegram_ops",
    code: "PED-ABCD1234",
    buyerName: "Ana Pérez",
    buyerPhone: "593991234567",
    fulfillmentMethod: "pickup",
    currency: "USD",
    orientativeTotalMinor: 350,
    items: [{ sku: "PAN-01", qty: 1 }],
    ...overrides,
  };
}

describe("validateOrderShape", () => {
  it("acepta un pedido válido", () => {
    expect(validateOrderShape(validOrder())).toBeNull();
  });

  it.each([
    [null, "invalid_order"],
    [validOrder({ channel: "whatsapp_cloud" }), "invalid_channel"],
    [validOrder({ code: "PED-abc" }), "invalid_code"],
    [validOrder({ buyerName: "A" }), "invalid_buyer"],
    [validOrder({ buyerPhone: "123" }), "invalid_phone"],
    [validOrder({ fulfillmentMethod: "envio" }), "invalid_fulfillment"],
    [validOrder({ items: [] }), "invalid_items"],
  ])("rechaza %#", (order, error) => {
    expect(validateOrderShape(order)).toBe(error);
  });

  // V-13 / AR-03: the buyer name follows the SAME rule as the storefront (packages/core):
  // 2–60 characters after trimming, no HTML.
  it.each([
    ["con HTML", "<b>Ana</b>"],
    ["con script", "Ana <script>"],
    ["con javascript:", "javascript:alert(1)"],
    ["de 61 caracteres", "a".repeat(61)],
    ["de 70 caracteres", "a".repeat(70)],
    ["solo espacios", "     "],
  ])("rechaza un nombre %s", (_label, buyerName) => {
    expect(validateOrderShape(validOrder({ buyerName }))).toBe("invalid_buyer");
  });

  it.each([
    ["de 2 caracteres", "Al"],
    ["de 60 caracteres", "a".repeat(60)],
    ["con espacios alrededor", "  Ana Pérez  "],
  ])("acepta un nombre %s", (_label, buyerName) => {
    expect(validateOrderShape(validOrder({ buyerName }))).toBeNull();
  });

  it("el teléfono se valida con la regla de core (8 a 15 dígitos)", () => {
    expect(validateOrderShape(validOrder({ buyerPhone: "1234567" }))).toBe(
      "invalid_phone",
    );
    expect(validateOrderShape(validOrder({ buyerPhone: "1".repeat(16) }))).toBe(
      "invalid_phone",
    );
    expect(validateOrderShape(validOrder({ buyerPhone: "593abc99123" }))).toBe(
      "invalid_phone",
    );
    expect(
      validateOrderShape(validOrder({ buyerPhone: "593991234567" })),
    ).toBeNull();
  });

  it("rechaza demasiados ítems", () => {
    const items = Array.from({ length: 51 }, () => ({ sku: "PAN-01", qty: 1 }));
    expect(validateOrderShape(validOrder({ items }))).toBe("invalid_items");
  });
});

describe("validateOrderShape: opciones de cada línea", () => {
  const withOptions = (options: unknown) =>
    validOrder({ items: [{ sku: "PAN-01", qty: 1, options }] });

  it.each([[{ color: "Negro", talla: "M" }], [{}], [undefined], [null]])(
    "acepta %j",
    (options) => {
      expect(validateOrderShape(withOptions(options))).toBeNull();
    },
  );

  it.each([
    ["un arreglo con salto de línea", { x: ["a\nTotal servidor: USD 0.01"] }],
    ["un objeto anidado", { x: { y: "a" } }],
    ["un número", { talla: 38 }],
    ["una lista en vez de objeto", ["a"]],
    ["un texto en vez de objeto", "M"],
    ["un valor demasiado largo", { talla: "M".repeat(61) }],
    [
      "demasiadas claves",
      Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`k${i}`, "x"])),
    ],
    ["un valor con <", { talla: "<b>M" }],
  ])("rechaza %s", (_n, options) => {
    expect(validateOrderShape(withOptions(options))).toBe("invalid_items");
  });
});

describe("recalculateTotalMinor", () => {
  it("suma qty por precio del catálogo", () => {
    const r = recalculateTotalMinor(
      [
        { sku: "PAN-01", qty: 2 },
        { sku: "tor-02", qty: 1 },
      ],
      rows,
    );
    expect(r).toEqual({ ok: true, totalMinor: 1900 });
  });

  it("rechaza sku desconocido", () => {
    expect(recalculateTotalMinor([{ sku: "NOPE", qty: 1 }], rows)).toEqual({
      ok: false,
      error: "unknown_sku:NOPE",
    });
  });

  it.each([0, -1, 1.5, "2", 1000])("rechaza qty inválida %s", (qty) => {
    expect(recalculateTotalMinor([{ sku: "PAN-01", qty }], rows)).toEqual({
      ok: false,
      error: "items_invalid",
    });
  });

  it("rechaza lista vacía", () => {
    expect(recalculateTotalMinor([], rows)).toEqual({
      ok: false,
      error: "items_invalid",
    });
  });
});

type AlertOpts = Parameters<typeof formatAlert>[2];
/** Solo el texto del aviso; `storeName` vacío por defecto en estas pruebas. */
function formatTelegramMessage(
  order: Parameters<typeof formatAlert>[0],
  total: number,
  opts: Partial<AlertOpts> = {},
): string {
  return formatAlert(order, total, { storeName: "", ...opts }).text;
}

describe("formatTelegramMessage", () => {
  it("usa el total del servidor y añade enlace wa.me", () => {
    const text = formatTelegramMessage(validOrder(), 350);
    expect(text).toContain("PED-ABCD1234");
    expect(text).toContain("Total servidor: USD 3.50");
    expect(text).toContain("https://wa.me/593991234567?text=");
    expect(text).not.toContain("nota interna");
  });

  it("el mensaje al comprador es cordial y detalla el pedido con nombres reales", () => {
    const text = formatTelegramMessage(
      validOrder({
        items: [
          { sku: "PAN-01", qty: 2, options: { semillas: "Sin semillas" } },
          { sku: "PAN-02", qty: 1 },
        ],
        orientativeTotalMinor: 1800,
      }),
      1800,
      {
        storeName: "Horno del Barrio",
        catalog: [
          {
            sku: "PAN-01",
            priceMinor: 450,
            available: true,
            name: "Pan de masa madre",
          },
          { sku: "PAN-02", priceMinor: 150, available: true, name: "Baguette" },
        ],
      },
    );
    const msg = decodeURIComponent(text.split("?text=")[1] ?? "");
    expect(msg).toBe(
      [
        "¡Hola Ana Pérez! Muchas gracias por comprar con nosotros en Horno del Barrio.",
        "",
        "Recibimos tu pedido PED-ABCD1234:",
        "• 2 × Pan de masa madre (Sin semillas)",
        "• 1 × Baguette",
        "",
        "Total: USD 18.00",
        "",
        "En un momento te escribimos para coordinar el pago y la entrega. ¡Que lo disfrutes!",
      ].join("\n"),
    );
    expect(msg).not.toMatch(/lo confirma el negocio|PAN-0/);
  });

  it("sin nombre de negocio ni catálogo, el mensaje sigue siendo cortés", () => {
    const text = formatTelegramMessage(validOrder(), 350);
    const msg = decodeURIComponent(text.split("?text=")[1] ?? "");
    expect(msg).toContain("¡Hola Ana Pérez! Muchas gracias por tu compra.");
    expect(msg).toContain("PED-ABCD1234");
  });

  it("anota cuando el cliente manipuló el total", () => {
    const text = formatTelegramMessage(
      validOrder({ orientativeTotalMinor: 1 }),
      350,
    );
    expect(text).toContain("cliente envió 1; servidor usa 350");
  });

  it("incluye opciones del ítem", () => {
    const text = formatTelegramMessage(
      validOrder({
        items: [{ sku: "PAN-01", qty: 2, options: { tamaño: "grande" } }],
      }),
      700,
    );
    expect(text).toContain("PAN-01 x 2 (tamaño: grande)");
  });
});

describe("aviso de pedido: primera línea con la tienda", () => {
  const order = {
    channel: "telegram_ops",
    code: "PED-ABCD1234",
    buyerName: "Ana Pérez",
    buyerPhone: "593991234567",
    fulfillmentMethod: "pickup",
    items: [{ sku: "PAN-01", qty: 1 }],
  };

  it("empieza por «<tienda> · Pedido nuevo <código>» y esa línea va en negrita", () => {
    const alert = formatAlert(order, 350, { storeName: "Horno del Barrio" });
    const first = "Horno del Barrio · Pedido nuevo PED-ABCD1234";
    expect(alert.text.startsWith(`${first}\n`)).toBe(true);
    expect(alert.entities).toEqual([
      { type: "bold", offset: 0, length: first.length },
    ]);
    // la línea que era solo el código ya no está
    expect(alert.text.split("\n").filter((l) => l === "PED-ABCD1234")).toEqual(
      [],
    );
  });

  it("cuenta la negrita en unidades UTF-16 (acentos y emoji)", () => {
    const alert = formatAlert(order, 350, { storeName: "Café Ñandú 🍰" });
    const len = alert.entities[0]!.length;
    expect(alert.text.slice(0, len)).toBe(
      "Café Ñandú 🍰 · Pedido nuevo PED-ABCD1234",
    );
    expect(alert.text[len]).toBe("\n");
  });

  it("un nombre con saltos de línea queda en una sola línea", () => {
    const alert = formatAlert(order, 350, { storeName: "Mi\ntienda\n·\nX" });
    const len = alert.entities[0]!.length;
    expect(alert.text.slice(0, len)).not.toContain("\n");
    expect(alert.text[len]).toBe("\n");
  });
});

describe("catálogo vivo", () => {
  it("liveToRows convierte precio mayor a menor", () => {
    expect(
      liveToRows({
        fetchedAt: "2026-11-05T00:00:00.000Z",
        source: "live",
        closedToday: false,
        products: [{ sku: "PAN-01", precio: 3.5, disponible: false }],
      }),
    ).toEqual([{ sku: "PAN-01", priceMinor: 350, available: false }]);
  });

  it("recalculateTotalMinor rechaza SKU no disponible", () => {
    expect(
      recalculateTotalMinor(
        [{ sku: "PAN-01", qty: 1 }],
        [{ sku: "PAN-01", priceMinor: 350, available: false }],
      ),
    ).toEqual({ ok: false, error: "sku_unavailable:PAN-01" });
  });

  it("rechaza delivery sin dirección", () => {
    const o = {
      channel: "telegram_ops",
      code: "PED-ABCD1234",
      buyerName: "Ana Pérez",
      buyerPhone: "593991234567",
      fulfillmentMethod: "delivery",
      items: [{ sku: "PAN-01", qty: 1 }],
    };
    expect(validateOrderShape(o)).toBe("invalid_address");
  });
  it("rechaza delivery con dirección sin dígito", () => {
    const o = {
      channel: "telegram_ops",
      code: "PED-ABCD1234",
      buyerName: "Ana Pérez",
      buyerPhone: "593991234567",
      fulfillmentMethod: "delivery",
      deliveryAddress: "Calle sin numero",
      items: [{ sku: "PAN-01", qty: 1 }],
    };
    expect(validateOrderShape(o)).toBe("invalid_address");
  });
  it("acepta delivery con dirección válida", () => {
    const o = {
      channel: "telegram_ops",
      code: "PED-ABCD1234",
      buyerName: "Ana Pérez",
      buyerPhone: "593991234567",
      fulfillmentMethod: "delivery",
      deliveryAddress: "Calle 1 #23",
      items: [{ sku: "PAN-01", qty: 1 }],
    };
    expect(validateOrderShape(o)).toBeNull();
  });
  it("rechaza pickup con deliveryAddress presente", () => {
    const o = {
      channel: "telegram_ops",
      code: "PED-ABCD1234",
      buyerName: "Ana Pérez",
      buyerPhone: "593991234567",
      fulfillmentMethod: "pickup",
      deliveryAddress: "Calle 1 #23",
      items: [{ sku: "PAN-01", qty: 1 }],
    };
    expect(validateOrderShape(o)).toBe("invalid_address");
  });
  it("acepta pickup sin deliveryAddress", () => {
    const o = {
      channel: "telegram_ops",
      code: "PED-ABCD1234",
      buyerName: "Ana Pérez",
      buyerPhone: "593991234567",
      fulfillmentMethod: "pickup",
      items: [{ sku: "PAN-01", qty: 1 }],
    };
    expect(validateOrderShape(o)).toBeNull();
  });
});

describe("formatTelegramMessage — dirección", () => {
  it("incluye la línea Dirección en pedidos a domicilio", () => {
    const order = {
      channel: "telegram_ops",
      code: "PED-ABCD1234",
      buyerName: "Ana Pérez",
      buyerPhone: "593991234567",
      fulfillmentMethod: "delivery",
      deliveryAddress: "Calle 1 #23",
      currency: "USD",
      items: [{ sku: "PAN-01", qty: 1 }],
    };
    const text = formatTelegramMessage(order, 350);
    expect(text).toContain("Dirección: Calle 1 #23");
  });
  it("no incluye la línea Dirección en pedidos de recogida", () => {
    const order = {
      channel: "telegram_ops",
      code: "PED-ABCD1234",
      buyerName: "Ana Pérez",
      buyerPhone: "593991234567",
      fulfillmentMethod: "pickup",
      currency: "USD",
      items: [{ sku: "PAN-01", qty: 1 }],
    };
    const text = formatTelegramMessage(order, 350);
    expect(text).not.toContain("Dirección");
  });
});

describe("buildOrderLines", () => {
  const rows: CatalogRow[] = [
    { sku: "PAN-01", priceMinor: 350, available: true },
    { sku: "TOR-02", priceMinor: 1200, available: true },
  ];

  it("copies the unit price of the catalog row into each line", () => {
    expect(
      buildOrderLines(
        [
          { sku: "pan-01", qty: 2, options: { tamano: "grande" } },
          { sku: "TOR-02", qty: 1 },
        ],
        rows,
      ),
    ).toEqual([
      {
        sku: "PAN-01",
        name: null,
        qty: 2,
        options: { tamano: "grande" },
        unitPriceMinor: 350,
      },
      { sku: "TOR-02", name: null, qty: 1, options: {}, unitPriceMinor: 1200 },
    ]);
  });

  it("copies the catalog name into each line (null when the row has none)", () => {
    const named: CatalogRow[] = [
      { sku: "PAN-01", priceMinor: 350, available: true, name: "Pan de masa" },
      { sku: "TOR-02", priceMinor: 1200, available: true },
    ];
    const lines = buildOrderLines(
      [
        { sku: "PAN-01", qty: 1 },
        { sku: "TOR-02", qty: 1 },
      ],
      named,
    );
    expect(lines.map((l) => l.name)).toEqual(["Pan de masa", null]);
  });

  it("sums to the same total recalculateTotalMinor returns", () => {
    const items = [
      { sku: "PAN-01", qty: 3 },
      { sku: "TOR-02", qty: 2 },
    ];
    const lines = buildOrderLines(items, rows);
    const total = lines.reduce((n, l) => n + l.qty * l.unitPriceMinor, 0);
    expect(recalculateTotalMinor(items, rows)).toEqual({
      ok: true,
      totalMinor: total,
    });
  });
});

describe("currency comes from the business, never from the buyer (V-07)", () => {
  const input = {
    channel: "telegram_ops",
    code: "PED-ABCD1234",
    buyerName: "Ana Pérez",
    buyerPhone: "593991234567",
    fulfillmentMethod: "pickup",
    items: [{ sku: "PAN-01", qty: 1 }],
  };

  it("formatTelegramMessage ignores order.currency and uses the business one", () => {
    const text = formatTelegramMessage({ ...input, currency: "COP" }, 1250, {
      currency: "USD",
    });
    expect(text).toContain("Total servidor: USD 12.50");
    expect(text).not.toContain("COP");
  });

  it("falls back to USD, not to what the buyer sent", () => {
    const text = formatTelegramMessage({ ...input, currency: "COP" }, 1250);
    expect(text).toContain("Total servidor: USD 12.50");
    expect(text).not.toContain("COP");
  });

  it("the wa.me summary carries the business currency too", () => {
    const text = formatTelegramMessage({ ...input, currency: "COP" }, 1250, {
      currency: "EUR",
    });
    expect(decodeURIComponent(text)).toContain("Total: EUR 12.50");
  });
});

describe("resolveStoreCurrency", () => {
  it.each([
    ["COP", "COP"],
    ["cop", "COP"],
    [" eur ", "EUR"],
  ])("accepts %j as %s", (raw, expected) => {
    expect(resolveStoreCurrency(raw)).toBe(expected);
  });

  it.each([undefined, "", "   ", "US", "USDD", "DÓLAR", "U$D", "12A"])(
    "falls back to USD for %j",
    (raw) => {
      expect(resolveStoreCurrency(raw)).toBe("USD");
    },
  );
});

describe("pedido con color y talla", () => {
  const colored = {
    channel: "telegram_ops",
    code: "PED-AAAA0001",
    buyerName: "Ana",
    buyerPhone: "593987654321",
    fulfillmentMethod: "pickup",
    items: [
      { sku: "ROPA-001", qty: 1, options: { color: "Negro", talla: "M" } },
    ],
  };
  it("pasa la validación y se guarda tal cual", () => {
    expect(validateOrderShape(colored)).toBeNull();
    const lines = buildOrderLines(colored.items, [
      { sku: "ROPA-001", priceMinor: 2500, available: true, name: "Camisa" },
    ]);
    expect(lines[0]!.options).toEqual({ color: "Negro", talla: "M" });
  });
  it("el aviso dice «Negro · M»; un pedido viejo sigue con «opcion: M»", () => {
    const alert = formatAlert(
      {
        ...colored,
        items: [
          ...colored.items,
          { sku: "PAN-01", qty: 2, options: { opcion: "M" } },
        ],
      } as never,
      5000,
      { storeName: "Tienda" },
    );
    expect(alert.text).toContain("ROPA-001 x 1 (Negro · M)");
    expect(alert.text).toContain("PAN-01 x 2 (opcion: M)");
  });
});
