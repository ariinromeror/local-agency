import { describe, expect, it } from "vitest";
import { OrderStoreError } from "./orders-store.js";
import { createStoreLookup } from "./store-lookup.js";

const KEY = "k".repeat(40);
const env = {
  SUPABASE_URL: "https://db.example.test",
  SUPABASE_SERVICE_ROLE_KEY: KEY,
};

const rowA = {
  tenant_id: "98b5e68c-809e-45b6-839c-53c6be4d2f64",
  name: "Horno del Barrio",
  currency: "USD",
  telegram_chat_id: "111",
  site_url: "https://horno-del-barrio.pages.dev",
};
const rowB = {
  tenant_id: "0c2f0b6e-7d5b-4f4e-8a55-111111111111",
  name: "Boutique Aurora",
  currency: "COP",
  telegram_chat_id: null,
  site_url: "https://boutique-aurora.pages.dev",
};

function setup(respond: (origin: string) => Response | Error) {
  const calls: { url: string; init: RequestInit }[] = [];
  let time = 1_000_000;
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const origin = (JSON.parse(String(init.body)) as { p_origin: string })
      .p_origin;
    const r = respond(origin);
    if (r instanceof Error) throw r;
    return r;
  }) as unknown as typeof fetch;
  const lookup = createStoreLookup({ fetchImpl, now: () => time });
  return { lookup, calls, advance: (ms: number) => (time += ms) };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

describe("createStoreLookup", () => {
  it("encuentra la tienda y manda la clave de servicio", async () => {
    const { lookup, calls } = setup(() => json([rowA]));
    const store = await lookup.find(env, rowA.site_url);
    expect(store).toEqual({
      tenantId: rowA.tenant_id,
      name: "Horno del Barrio",
      currency: "USD",
      telegramChatId: "111",
      siteUrl: rowA.site_url,
    });
    expect(calls[0]?.url).toBe(
      "https://db.example.test/rest/v1/rpc/store_for_origin",
    );
    const h = calls[0]?.init.headers as Record<string, string>;
    expect(h.apikey).toBe(KEY);
    expect(h.authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      p_origin: rowA.site_url,
    });
  });

  it("recuerda la tienda 60 s y luego vuelve a consultar", async () => {
    const { lookup, calls, advance } = setup(() => json([rowA]));
    await lookup.find(env, rowA.site_url);
    advance(59_000);
    await lookup.find(env, rowA.site_url);
    expect(calls).toHaveLength(1);
    advance(1_000);
    await lookup.find(env, rowA.site_url);
    expect(calls).toHaveLength(2);
  });

  it("un origen desconocido da null, se recuerda 30 s y luego se vuelve a consultar", async () => {
    const { lookup, calls, advance } = setup(() => json([]));
    expect(await lookup.find(env, "https://nadie.pages.dev")).toBeNull();
    advance(29_000);
    expect(await lookup.find(env, "https://nadie.pages.dev")).toBeNull();
    expect(calls).toHaveLength(1);
    advance(1_000);
    await lookup.find(env, "https://nadie.pages.dev");
    expect(calls).toHaveLength(2);
  });

  it("un 500 lanza store_unavailable, no se guarda y no filtra la clave", async () => {
    let fail = true;
    const { lookup, calls } = setup(() =>
      fail ? json({ message: `boom ${KEY}` }, 500) : json([rowA]),
    );
    const err = await lookup.find(env, rowA.site_url).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(OrderStoreError);
    expect((err as OrderStoreError).code).toBe("store_unavailable");
    expect((err as Error).message).not.toContain(KEY);
    fail = false;
    expect((await lookup.find(env, rowA.site_url))?.name).toBe(
      "Horno del Barrio",
    );
    expect(calls).toHaveLength(2);
  });

  it("un fallo de red lanza store_unavailable y vuelve a consultar", async () => {
    let fail = true;
    const { lookup, calls } = setup(() =>
      fail ? new Error(`down ${KEY}`) : json([rowA]),
    );
    const err = await lookup.find(env, rowA.site_url).catch((e: unknown) => e);
    expect((err as OrderStoreError).code).toBe("store_unavailable");
    expect((err as Error).message).not.toContain(KEY);
    fail = false;
    await lookup.find(env, rowA.site_url);
    expect(calls).toHaveLength(2);
  });

  it("sin configuración o con una forma inesperada lanza store_unavailable", async () => {
    const { lookup } = setup(() => json({ not: "an array" }));
    await expect(lookup.find({}, rowA.site_url)).rejects.toMatchObject({
      code: "store_unavailable",
    });
    await expect(lookup.find(env, rowA.site_url)).rejects.toMatchObject({
      code: "store_unavailable",
    });
  });

  it("ignora sheet_id y catalog_source si una base aún los manda (antes de M8)", async () => {
    const viejo = { ...rowA, sheet_id: "SHEET-A", catalog_source: "sheet" };
    const { lookup } = setup(() => json([viejo]));
    const store = await lookup.find(env, rowA.site_url);
    expect(store).toEqual({
      tenantId: rowA.tenant_id,
      name: "Horno del Barrio",
      currency: "USD",
      telegramChatId: "111",
      siteUrl: rowA.site_url,
    });
  });

  it("no mezcla las tiendas de dos orígenes", async () => {
    const { lookup, calls } = setup((o) =>
      json([o === rowA.site_url ? rowA : rowB]),
    );
    const a = await lookup.find(env, rowA.site_url);
    const b = await lookup.find(env, rowB.site_url);
    expect(a?.name).toBe("Horno del Barrio");
    expect(b?.name).toBe("Boutique Aurora");
    expect(b?.telegramChatId).toBeNull();
    expect(calls).toHaveLength(2);
  });

  it("guarda como máximo 1000 entradas: sale la más vieja", async () => {
    const { lookup, calls } = setup(() => json([rowA]));
    for (let i = 0; i < 1001; i++)
      await lookup.find(env, `https://s${i}.pages.dev`);
    expect(calls).toHaveLength(1001);
    await lookup.find(env, "https://s1000.pages.dev");
    expect(calls).toHaveLength(1001);
    await lookup.find(env, "https://s0.pages.dev");
    expect(calls).toHaveLength(1002);
  });
});
