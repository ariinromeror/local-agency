import { describe, expect, it } from "vitest";
import {
  activeVariants,
  buildProductBody,
  gridTotals,
  validateForm,
  variantGrid,
  type FormValues,
} from "./product-form.js";

const base: FormValues = {
  name: " Camisa ",
  price: "19.50",
  salePrice: "",
  lowStockAlert: "",
  category: "Ropa",
  description: "Lino",
  sizes: [],
  colors: [],
  imageUrls: ["https://x/p.jpg"],
  imageColors: {},
  stock: "",
  noStockControl: true,
  optionStock: {},
  active: true,
};

const sizes: FormValues = {
  ...base,
  sizes: ["S", "M", "L"],
  optionStock: { S: "3", M: " 2 ", L: "0" },
};

describe("validateForm", () => {
  it("la oferta vacía vale; una menor que el precio vale", () => {
    expect(validateForm({ ...base, salePrice: "" })).toBeNull();
    expect(validateForm({ ...base, salePrice: "15" })).toBeNull();
  });
  it("una oferta igual o mayor que el precio, o que no es número, da sale_price", () => {
    expect(validateForm({ ...base, price: "20", salePrice: "25" })).toBe(
      "sale_price",
    );
    expect(validateForm({ ...base, price: "20", salePrice: "20" })).toBe(
      "sale_price",
    );
    expect(validateForm({ ...base, salePrice: "abc" })).toBe("sale_price");
    expect(validateForm({ ...base, salePrice: "0" })).toBe("sale_price");
  });
  it("acepta un formulario completo", () => {
    expect(validateForm(base)).toBeNull();
  });
  it("marca el primer campo que falla", () => {
    expect(validateForm({ ...base, name: " " })).toBe("name");
    expect(validateForm({ ...base, price: "0" })).toBe("price");
    expect(validateForm({ ...base, category: "" })).toBe("category");
    expect(validateForm({ ...base, imageUrls: [] })).toBe("photo");
    expect(validateForm({ ...base, noStockControl: false, stock: "-1" })).toBe(
      "stock",
    );
    expect(validateForm({ ...base, noStockControl: false, stock: "" })).toBe(
      "stock",
    );
  });
});

describe("validateForm: categoría libre y fotos", () => {
  it("acepta una categoría escrita por el dueño", () => {
    expect(validateForm({ ...base, category: "Gorras" })).toBeNull();
  });
  it("rechaza la categoría vacía o de más de 40 letras", () => {
    expect(validateForm({ ...base, category: "   " })).toBe("category");
    expect(validateForm({ ...base, category: "a".repeat(41) })).toBe(
      "category",
    );
    expect(validateForm({ ...base, category: "a".repeat(40) })).toBeNull();
  });
  it("pide al menos una foto y no más de 6", () => {
    expect(validateForm({ ...base, imageUrls: [] })).toBe("photo");
    const seven = ["a", "b", "c", "d", "e", "f", "g"];
    expect(validateForm({ ...base, imageUrls: seven })).toBe("photo_count");
    expect(validateForm({ ...base, imageUrls: seven.slice(0, 6) })).toBeNull();
  });
});

describe("validateForm: aviso de poco stock", () => {
  it("vacío vale; un entero desde 1 vale", () => {
    expect(validateForm({ ...base, lowStockAlert: "" })).toBeNull();
    expect(validateForm({ ...base, lowStockAlert: " 3 " })).toBeNull();
  });
  it("0, negativo, decimal, texto o más de un millón dan low_stock", () => {
    for (const bad of ["0", "-1", "2.5", "abc", "1000001"]) {
      expect(validateForm({ ...base, lowStockAlert: bad })).toBe("low_stock");
    }
  });
});

describe("buildProductBody", () => {
  it("manda el aviso como número, o null si está vacío", () => {
    const con = buildProductBody(
      { ...base, lowStockAlert: " 3 " },
      { stockChanged: false },
      null,
    );
    expect(con.lowStockAlert).toBe(3);
    expect(
      buildProductBody(base, { stockChanged: false }, null).lowStockAlert,
    ).toBeNull();
  });
  it("arma el cuerpo sin mandar el negocio", () => {
    const body = buildProductBody(base, { stockChanged: false }, "2026-01-01");
    expect(body).toEqual({
      name: "Camisa",
      priceMinor: 1950,
      salePriceMinor: null,
      lowStockAlert: null,
      category: "Ropa",
      description: "Lino",
      options: {},
      imageUrls: ["https://x/p.jpg"],
      imageColors: {},
      active: true,
      expectedUpdatedAt: "2026-01-01",
    });
    expect("stock" in body).toBe(false);
  });
  it("manda la oferta en centavos, o null si está vacía", () => {
    const con = buildProductBody(
      { ...base, salePrice: "15" },
      { stockChanged: false },
      null,
    );
    expect(con.salePriceMinor).toBe(1500);
    expect(
      buildProductBody(base, { stockChanged: false }, null).salePriceMinor,
    ).toBeNull();
  });
  it("solo manda stock si el dueño lo cambió", () => {
    const sin = buildProductBody(base, { stockChanged: true }, null);
    expect(sin.stock).toBeNull();
    const con = buildProductBody(
      { ...base, noStockControl: false, stock: "5" },
      { stockChanged: true },
      null,
    );
    expect(con.stock).toBe(5);
  });
  it("manda las fotos en orden", () => {
    const body = buildProductBody(
      { ...base, imageUrls: ["c", "a", "b"] },
      { stockChanged: false },
      null,
    );
    expect(body.imageUrls).toEqual(["c", "a", "b"]);
    expect("imageUrl" in body).toBe(false);
  });
  it("une la categoría escrita a la que ya existe y limpia los espacios", () => {
    const only = (category: string, known: string[]) =>
      buildProductBody(
        { ...base, category },
        { stockChanged: false },
        null,
        known,
      ).category;
    expect(only("ropa", ["Ropa"])).toBe("Ropa");
    expect(only("  Bebidas   frías ", ["Ropa"])).toBe("Bebidas frías");
  });
});

describe("cantidad por talla", () => {
  it("valida que cada talla tenga una cantidad entera de 0 o más", () => {
    expect(validateForm(sizes)).toBeNull();
    expect(
      validateForm({ ...sizes, optionStock: { S: "3", M: "", L: "0" } }),
    ).toBe("option_stock");
    expect(
      validateForm({ ...sizes, optionStock: { S: "-1", M: "2", L: "0" } }),
    ).toBe("option_stock");
    expect(
      validateForm({ ...sizes, optionStock: { S: "1.5", M: "2", L: "0" } }),
    ).toBe("option_stock");
    expect(validateForm({ ...sizes, optionStock: { S: "3", M: "2" } })).toBe(
      "option_stock",
    );
  });
  it("sin tallas marcadas no se piden cantidades por talla", () => {
    expect(validateForm({ ...sizes, sizes: [], optionStock: {} })).toBeNull();
  });
  it("con una talla marcada y su casilla vacía falla option_stock", () => {
    expect(
      validateForm({ ...base, sizes: ["M"], optionStock: { M: "" } }),
    ).toBe("option_stock");
  });
  it("con tallas no valida la cantidad única", () => {
    expect(
      validateForm({ ...sizes, noStockControl: false, stock: "x" }),
    ).toBeNull();
  });
  it("manda el mapa en el orden de las opciones y sin stock, si cambió", () => {
    const body = buildProductBody(
      sizes,
      { stockChanged: true, optionStockChanged: true },
      null,
    );
    expect(body.optionStock).toEqual({ S: 3, M: 2, L: 0 });
    expect(Object.keys(body.optionStock ?? {})).toEqual(["S", "M", "L"]);
    expect("stock" in body).toBe(false);
  });
  it("no manda el mapa si no cambió (no pisa las ventas)", () => {
    const body = buildProductBody(
      sizes,
      { stockChanged: false, optionStockChanged: false },
      null,
    );
    expect("optionStock" in body).toBe(false);
    expect("stock" in body).toBe(false);
  });
  it("manda las tallas en el orden fijo", () => {
    const body = buildProductBody(
      { ...base, sizes: ["M", "S"], optionStock: { S: "2", M: "0" } },
      { stockChanged: false, optionStockChanged: true },
      null,
    );
    expect(body.options).toEqual({ Opciones: ["S", "M"] });
    expect(body.optionStock).toEqual({ S: 2, M: 0 });
  });
  it("conserva una talla vieja y su cantidad", () => {
    const body = buildProductBody(
      { ...base, sizes: ["Única"], optionStock: { Única: "4" } },
      { stockChanged: false, optionStockChanged: true },
      null,
    );
    expect(body.options).toEqual({ Opciones: ["Única"] });
    expect(body.optionStock).toEqual({ Única: 4 });
  });
  it("sin tallas manda la cantidad única; el mapa solo si cambió", () => {
    const body = buildProductBody(
      { ...base, noStockControl: false, stock: "5" },
      { stockChanged: true },
      null,
    );
    expect(body.stock).toBe(5);
    expect("optionStock" in body).toBe(false);
  });
  it("al quitar todas las tallas manda optionStock null y la cantidad única", () => {
    const body = buildProductBody(
      { ...sizes, sizes: [], noStockControl: false, stock: "5" },
      { stockChanged: false, optionStockChanged: true },
      null,
    );
    expect(body.optionStock).toBeNull();
    expect(body.stock).toBe(5);
    const none = buildProductBody(
      { ...sizes, sizes: [], noStockControl: true },
      { stockChanged: false, optionStockChanged: true },
      null,
    );
    expect(none.optionStock).toBeNull();
    expect(none.stock).toBeNull();
  });
});

const colored: FormValues = {
  ...base,
  sizes: ["S", "M"],
  colors: ["Negro", "Rojo"],
  optionStock: { "Negro|S": "3", "Negro|M": "2", "Rojo|S": "1", "Rojo|M": "0" },
};

describe("variantGrid", () => {
  it("2 colores y 3 tallas dan una tablita de 2 × 3", () => {
    expect(
      variantGrid({
        ...base,
        colors: ["Negro", "Rojo"],
        sizes: ["L", "S", "M"],
      }),
    ).toEqual({ rows: ["Negro", "Rojo"], cols: ["S", "M", "L"] });
  });
  it("sin colores hay una sola fila sin nombre", () => {
    expect(variantGrid({ ...base, sizes: ["S", "M"] })).toEqual({
      rows: [null],
      cols: ["S", "M"],
    });
  });
  it("sin tallas hay una sola columna sin nombre", () => {
    expect(variantGrid({ ...base, colors: ["Negro"] })).toEqual({
      rows: ["Negro"],
      cols: [null],
    });
  });
  it("sin colores ni tallas es una sola celda", () => {
    expect(variantGrid(base)).toEqual({ rows: [null], cols: [null] });
  });
});

describe("activeVariants", () => {
  it("son las claves de la tablita: color|talla, talla o color", () => {
    expect(activeVariants(colored)).toEqual([
      "Negro|S",
      "Negro|M",
      "Rojo|S",
      "Rojo|M",
    ]);
    expect(activeVariants({ ...base, sizes: ["S"] })).toEqual(["S"]);
    expect(activeVariants({ ...base, colors: ["Negro"] })).toEqual(["Negro"]);
  });
  it("sin colores ni tallas no hay mapa (null)", () => {
    expect(activeVariants(base)).toBeNull();
  });
});

describe("gridTotals", () => {
  it("suma por fila y en total; vacío o malo cuenta 0", () => {
    expect(
      gridTotals({
        ...colored,
        optionStock: {
          "Negro|S": "3",
          "Negro|M": " 2 ",
          "Rojo|S": "1",
          "Rojo|M": "",
        },
      }),
    ).toEqual({ byRow: [5, 1], total: 6 });
  });
  it("sin colores hay una sola fila", () => {
    expect(gridTotals(sizes)).toEqual({ byRow: [5], total: 5 });
  });
});

describe("colores en validateForm", () => {
  it("una tablita completa vale", () => {
    expect(validateForm(colored)).toBeNull();
  });
  it("más de 10 colores, uno con «|», de más de 20 letras o repetido dan color", () => {
    const many = Array.from({ length: 11 }, (_, i) => `C${i}`);
    expect(validateForm({ ...colored, colors: many })).toBe("color");
    expect(validateForm({ ...colored, colors: ["Az|ul"] })).toBe("color");
    expect(validateForm({ ...colored, colors: ["a".repeat(21)] })).toBe(
      "color",
    );
    expect(validateForm({ ...colored, colors: ["Negro", "negro"] })).toBe(
      "color",
    );
  });
  it("una celda vacía de la tablita da option_stock", () => {
    expect(
      validateForm({
        ...colored,
        optionStock: { ...colored.optionStock, "Rojo|M": "" },
      }),
    ).toBe("option_stock");
  });
  it("colores sin tallas piden una cantidad por color", () => {
    const only: FormValues = {
      ...base,
      colors: ["Negro", "Rojo"],
      optionStock: { Negro: "3", Rojo: "" },
    };
    expect(validateForm(only)).toBe("option_stock");
    expect(
      validateForm({ ...only, optionStock: { Negro: "3", Rojo: "0" } }),
    ).toBeNull();
  });
});

describe("colores en buildProductBody", () => {
  it("manda options.Colores y las cantidades por color|talla", () => {
    const body = buildProductBody(
      colored,
      { stockChanged: false, optionStockChanged: true },
      null,
    );
    expect(body.options).toEqual({
      Opciones: ["S", "M"],
      Colores: ["Negro", "Rojo"],
    });
    expect(body.optionStock).toEqual({
      "Negro|S": 3,
      "Negro|M": 2,
      "Rojo|S": 1,
      "Rojo|M": 0,
    });
    expect("stock" in body).toBe(false);
  });
  it("quitar un color borra sus claves", () => {
    const body = buildProductBody(
      { ...colored, colors: ["Negro"] },
      { stockChanged: false, optionStockChanged: true },
      null,
    );
    expect(body.optionStock).toEqual({ "Negro|S": 3, "Negro|M": 2 });
    expect(body.options).toEqual({ Opciones: ["S", "M"], Colores: ["Negro"] });
  });
  it("colores sin tallas: una cantidad por color", () => {
    const body = buildProductBody(
      {
        ...base,
        colors: ["Negro", "Rojo"],
        optionStock: { Negro: "3", Rojo: "1" },
      },
      { stockChanged: false, optionStockChanged: true },
      null,
    );
    expect(body.options).toEqual({ Colores: ["Negro", "Rojo"] });
    expect(body.optionStock).toEqual({ Negro: 3, Rojo: 1 });
  });
  it("siempre manda imageColors, sin las fotos ni los colores que ya no existen", () => {
    const urls = ["https://x/a.jpg", "https://x/b.jpg"];
    const body = buildProductBody(
      {
        ...colored,
        imageUrls: urls,
        imageColors: {
          "https://x/a.jpg": "Rojo",
          "https://x/b.jpg": "Verde",
          "https://x/borrada.jpg": "Negro",
        },
      },
      { stockChanged: false, optionStockChanged: false },
      null,
    );
    expect(body.imageColors).toEqual({ "https://x/a.jpg": "Rojo" });
    expect(
      buildProductBody(base, { stockChanged: true }, null).imageColors,
    ).toEqual({});
  });
  it("sin colores no manda la clave Colores", () => {
    const body = buildProductBody(
      sizes,
      { stockChanged: false, optionStockChanged: true },
      null,
    );
    expect("Colores" in body.options).toBe(false);
  });

  it("es determinista: la misma entrada da el mismo cuerpo", () => {
    const a = buildProductBody(base, { stockChanged: true }, "2026-01-01");
    const b = buildProductBody(base, { stockChanged: true }, "2026-01-01");
    expect(a).toEqual(b);
  });
});

describe("tallas propias en validateForm", () => {
  const range = (n: number) =>
    Array.from({ length: n }, (_, i) => String(i + 1));
  it("21 tallas dan size", () => {
    expect(validateForm({ ...base, sizes: range(21) })).toBe("size");
  });
  it("10 colores × 21 tallas dan size", () => {
    const colors = Array.from({ length: 10 }, (_, i) => `Color${i}`);
    expect(validateForm({ ...base, colors, sizes: range(21) })).toBe("size");
  });
  it("una talla de 13 letras da size", () => {
    expect(validateForm({ ...base, sizes: ["a".repeat(13)] })).toBe("size");
  });
  it("tallas viejas («Única», «38») siguen siendo válidas", () => {
    expect(
      validateForm({
        ...base,
        sizes: ["Única", "38"],
        optionStock: { Única: "1", "38": "2" },
      }),
    ).toBeNull();
  });
  it("buildProductBody guarda las tallas en el orden estándar", () => {
    const body = buildProductBody(
      { ...base, sizes: ["42", "M", "Única", "36", "S"] },
      { stockChanged: false },
      null,
    );
    expect(body.options).toEqual({
      Opciones: ["S", "M", "36", "42", "Única"],
    });
  });
});
