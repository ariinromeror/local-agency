import { describe, expect, it, vi } from "vitest";
import { createPanelCatalogService } from "./panel-catalog.js";

const KEY = "k".repeat(40);
const env = {
  SUPABASE_URL: "https://db.example.test",
  SUPABASE_SERVICE_ROLE_KEY: KEY,
};
const TENANT = "98b5e68c-809e-45b6-839c-53c6be4d2f64";

const rows = [
  { sku: "ROPA-001", name: "Camisa", price_minor: 1250, active: true },
  { sku: "ROPA-002", name: "Falda", price_minor: 2000, active: false },
];

function setup(respond: () => Response | Error) {
  const calls: { url: string; init: RequestInit }[] = [];
  let time = 1_000_000;
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const r = respond();
    if (r instanceof Error) throw r;
    return r;
  }) as unknown as typeof fetch;
  const svc = createPanelCatalogService({ fetchImpl, now: () => time });
  return { svc, calls, advance: (ms: number) => (time += ms) };
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

describe("createPanelCatalogService", () => {
  it("cobra el precio de oferta si existe y es menor; si no, el normal", async () => {
    const { svc, calls } = setup(() =>
      json([
        {
          sku: "A",
          name: "A",
          price_minor: 2000,
          sale_price_minor: 1500,
          active: true,
        },
        {
          sku: "B",
          name: "B",
          price_minor: 2000,
          sale_price_minor: null,
          active: true,
        },
        {
          sku: "C",
          name: "C",
          price_minor: 2000,
          sale_price_minor: 2500,
          active: true,
        },
      ]),
    );
    const live = await svc.get(env, TENANT);
    expect(calls[0]?.url).toContain("sale_price_minor");
    expect(live.products.map((p) => p.precio)).toEqual([15, 20, 20]);
  });
  it("lee catalog_items del negocio con la clave de servicio y pasa el precio a unidades", async () => {
    const { svc, calls } = setup(() => json(rows));
    const live = await svc.get(env, TENANT);
    expect(calls[0]?.url).toContain("/rest/v1/catalog_items?");
    expect(calls[0]?.url).toContain(`tenant_id=eq.${TENANT}`);
    const h = calls[0]?.init.headers as Record<string, string>;
    expect(h.authorization).toBe(`Bearer ${KEY}`);
    expect(live.source).toBe("live");
    expect(live.closedToday).toBe(false);
    expect(live.products).toEqual([
      { sku: "ROPA-001", precio: 12.5, disponible: true, nombre: "Camisa" },
      { sku: "ROPA-002", precio: 20, disponible: false, nombre: "Falda" },
    ]);
  });

  it("un SKU inactivo queda como no disponible (el pedido dirá «ya no está disponible»)", async () => {
    const { svc } = setup(() => json(rows));
    const live = await svc.get(env, TENANT);
    expect(live.products.find((p) => p.sku === "ROPA-002")?.disponible).toBe(
      false,
    );
  });

  it("recuerda 60 s; si falla usa la última lectura de menos de 10 min como stale", async () => {
    let fail = false;
    const { svc, calls, advance } = setup(() =>
      fail ? json({}, 500) : json(rows),
    );
    await svc.get(env, TENANT);
    advance(59_000);
    await svc.get(env, TENANT);
    expect(calls).toHaveLength(1);
    advance(2_000);
    fail = true;
    expect((await svc.get(env, TENANT)).source).toBe("stale");
    advance(600_000);
    await expect(svc.get(env, TENANT)).rejects.toThrow();
  });

  it("sin productos o con forma rara lanza (no hay catálogo vacío «válido»)", async () => {
    await expect(setup(() => json([])).svc.get(env, TENANT)).rejects.toThrow();
    await expect(
      setup(() => json({ no: 1 })).svc.get(env, TENANT),
    ).rejects.toThrow();
  });

  it("no mezcla negocios en la caché", async () => {
    const { svc, calls } = setup(() => json(rows));
    await svc.get(env, TENANT);
    await svc.get(env, "0c2f0b6e-7d5b-4f4e-8a55-111111111111");
    expect(calls).toHaveLength(2);
  });
});
