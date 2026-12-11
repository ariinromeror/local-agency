import { describe, expect, it, vi } from "vitest";
import {
  fetchPanelCatalog,
  fetchPanelSettings,
  mapPanelProducts,
  type PanelRow,
} from "./panel-catalog.ts";
import { mapStore } from "./map-store.ts";

const row = (over: Partial<PanelRow> = {}): PanelRow => ({
  sku: "ROPA-001",
  name: "Camisa",
  description: "De lino",
  price_minor: 1250,
  currency: "USD",
  category: "Ropa",
  options: { talla: ["S", "M"], color: ["Rojo"] },
  image_url: "https://x.test/a.jpg",
  image_urls: ["https://x.test/a.jpg"],
  stock: 4,
  ...over,
});

describe("mapPanelProducts", () => {
  it("arma el producto de la tienda: precio en unidades y opciones planas", () => {
    expect(mapPanelProducts([row()])).toEqual([
      {
        sku: "ROPA-001",
        nombre: "Camisa",
        descripcion: "De lino",
        precio: 12.5,
        moneda: "USD",
        categoria: "Ropa",
        opciones: ["S", "M", "Rojo"],
        imagenSrc: "https://x.test/a.jpg",
        imagenes: ["https://x.test/a.jpg"],
        opcionesAgotadas: [],
        colores: [],
        tallas: ["S", "M", "Rojo"],
        fotosPorColor: {},
        imagenAlt: "Camisa",
      },
    ]);
  });
  it("con oferta: precio normal y precioOferta en unidades", () => {
    const [p] = mapPanelProducts([
      row({ price_minor: 2000, sale_price_minor: 1500 }),
    ]);
    expect(p!.precio).toBe(20);
    expect(p!.precioOferta).toBe(15);
  });
  it("sin oferta (null, ausente o no menor) no hay precioOferta", () => {
    for (const sale of [null, undefined, 2000, 2500]) {
      const [p] = mapPanelProducts([
        row({ price_minor: 2000, sale_price_minor: sale }),
      ]);
      expect(p!.precioOferta).toBeUndefined();
    }
  });
  it("trae las tallas agotadas (solo las que están en las opciones)", () => {
    const [p] = mapPanelProducts([row({ sold_out_options: ["M", "XL"] })]);
    expect(p!.opcionesAgotadas).toEqual(["M"]);
  });
  it("sin sold_out_options (cantidad total o base vieja) no hay agotadas", () => {
    expect(
      mapPanelProducts([row({ sold_out_options: null })])[0]!.opcionesAgotadas,
    ).toEqual([]);
  });

  it("varias fotos: la primera es la portada y salen todas en orden", () => {
    const urls = [
      "https://x.test/a.jpg",
      "https://x.test/b.jpg",
      "https://x.test/c.jpg",
    ];
    const [p] = mapPanelProducts([
      row({ image_url: urls[0]!, image_urls: urls }),
    ]);
    expect(p?.imagenSrc).toBe(urls[0]);
    expect(p?.imagenes).toEqual(urls);
  });

  it("una foto que no es https se descarta de la lista", () => {
    const [p] = mapPanelProducts([
      row({ image_urls: ["https://x.test/a.jpg", "http://x.test/b.jpg"] }),
    ]);
    expect(p?.imagenes).toEqual(["https://x.test/a.jpg"]);
  });

  it("sin image_urls usa image_url como única foto", () => {
    const [p] = mapPanelProducts([
      row({ image_urls: null, image_url: "https://x.test/z.jpg" }),
    ]);
    expect(p?.imagenes).toEqual(["https://x.test/z.jpg"]);
    expect(p?.imagenSrc).toBe("https://x.test/z.jpg");
  });

  it("sin foto https usa la imagen de reserva y sin descripción queda vacía", () => {
    const [p] = mapPanelProducts([
      row({ image_url: null, image_urls: [], description: null }),
    ]);
    expect(p?.imagenSrc).toBe("/images/demo-bread.svg");
    expect(p?.imagenes).toEqual([]);
    expect(p?.descripcion).toBe("");
  });

  it("sin categoría (o en blanco) la tienda usa «Otros», para no pintar un filtro vacío", () => {
    for (const category of [null, "", "  "]) {
      const [p] = mapPanelProducts([row({ category })]);
      expect(p?.categoria).toBe("Otros");
    }
  });

  it("un producto con stock 0 no entra", () => {
    expect(
      mapPanelProducts([row({ stock: 0 }), row({ sku: "B-1" })]),
    ).toHaveLength(1);
  });
});

describe("mapPanelProducts con colores", () => {
  const colored = (over: Partial<PanelRow> = {}) =>
    row({
      options: { Colores: ["Negro", "Rojo"], Talla: ["S", "M"] },
      image_urls: ["https://x.test/a.jpg", "https://x.test/b.jpg"],
      image_colors: { "https://x.test/b.jpg": "Rojo" },
      sold_out_options: ["Negro|M", "Rojo|S", "Verde|S"],
      ...over,
    });
  it("separa colores y tallas y agrupa las fotos por color", () => {
    const [p] = mapPanelProducts([colored()]);
    expect(p!.colores).toEqual(["Negro", "Rojo"]);
    expect(p!.tallas).toEqual(["S", "M"]);
    expect(p!.fotosPorColor).toEqual({ Rojo: ["https://x.test/b.jpg"] });
  });
  it("las agotadas son claves color|talla; una clave que no existe se descarta", () => {
    const [p] = mapPanelProducts([colored()]);
    expect(p!.opcionesAgotadas).toEqual(["Negro|M", "Rojo|S"]);
  });
  it("una foto de un color que ya no existe, o que no es https, no cuenta", () => {
    const [p] = mapPanelProducts([
      colored({
        image_colors: {
          "https://x.test/b.jpg": "Verde",
          "http://x.test/c.jpg": "Rojo",
        },
      }),
    ]);
    expect(p!.fotosPorColor).toEqual({});
  });
  it("solo colores (sin tallas): las agotadas son el color solo", () => {
    const [p] = mapPanelProducts([
      colored({
        options: { Colores: ["Negro", "Rojo"] },
        sold_out_options: ["Rojo"],
      }),
    ]);
    expect(p!.tallas).toEqual([]);
    expect(p!.opcionesAgotadas).toEqual(["Rojo"]);
  });
  it("base vieja sin image_colors: sin fotos por color", () => {
    const [p] = mapPanelProducts([colored({ image_colors: undefined })]);
    expect(p!.fotosPorColor).toEqual({});
  });
});

describe("fetchPanelCatalog", () => {
  const env = {
    url: "https://db.example.test/",
    anonKey: "anon-key",
    tenantId: "t-1",
  };

  it("llama a panel_store_catalog con la clave pública y el negocio", async () => {
    const fetchImpl = vi.fn(async () => Response.json([row()]));
    const rows = await fetchPanelCatalog(
      env,
      fetchImpl as unknown as typeof fetch,
    );
    expect(rows).toHaveLength(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe("https://db.example.test/rest/v1/rpc/panel_store_catalog");
    expect(JSON.parse(String(init.body))).toEqual({ p_tenant_id: "t-1" });
    const h = init.headers as Record<string, string>;
    expect(h.apikey).toBe("anon-key");
    expect(h.authorization).toBe("Bearer anon-key");
  });

  it("un error de la base lanza (el build conserva la tienda anterior)", async () => {
    const f = vi.fn(async () => new Response("x", { status: 500 }));
    await expect(
      fetchPanelCatalog(env, f as unknown as typeof fetch),
    ).rejects.toThrow();
    const g = vi.fn(async () => Response.json({ no: 1 }));
    await expect(
      fetchPanelCatalog(env, g as unknown as typeof fetch),
    ).rejects.toThrow();
  });
});

describe("fetchPanelSettings", () => {
  const env = {
    url: "https://db.example.test/",
    anonKey: "anon-key",
    tenantId: "t-1",
  };

  it("trae texto_pago y la tienda lo muestra como textoPago", async () => {
    const f = vi.fn(async () =>
      Response.json({ nombre_negocio: "Aurora", texto_pago: "Efectivo" }),
    );
    const out = await fetchPanelSettings(
      { url: "https://db.example.test", anonKey: "k", tenantId: "t" },
      f as unknown as typeof fetch,
    );
    expect(mapStore(out).textoPago).toBe("Efectivo");
    expect(mapStore({ ...out, texto_pago: "" }).textoPago).toBeUndefined();
  });

  it("llama a panel_store_settings y devuelve las claves de la hoja Config", async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({ nombre_negocio: "Aurora", whatsapp: "593999" }),
    );
    const out = await fetchPanelSettings(
      env,
      fetchImpl as unknown as typeof fetch,
    );
    expect(out).toEqual({ nombre_negocio: "Aurora", whatsapp: "593999" });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      "https://db.example.test/rest/v1/rpc/panel_store_settings",
    );
    expect(JSON.parse(String(init.body))).toEqual({ p_tenant_id: "t-1" });
  });

  it("null (negocio en Sheet o sin ajustes) devuelve null", async () => {
    const f = vi.fn(async () => Response.json(null));
    expect(
      await fetchPanelSettings(env, f as unknown as typeof fetch),
    ).toBeNull();
  });

  it("un error de la base lanza", async () => {
    const f = vi.fn(async () => new Response("x", { status: 500 }));
    await expect(
      fetchPanelSettings(env, f as unknown as typeof fetch),
    ).rejects.toThrow();
  });
});
