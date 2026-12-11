import { afterEach, describe, expect, it, vi } from "vitest";
import type { OwnerContext } from "./auth.js";
import {
  createProduct,
  deleteProduct,
  listCatalog,
  updateProduct,
} from "./catalog.js";
import type { ProductInput } from "./catalog-schema.js";
import type { OwnerApiEnv } from "./env.js";
import { fakeFetch, jsonResponse } from "./fake-fetch.js";
import { ApiError } from "./http.js";

const env: OwnerApiEnv = {
  SUPABASE_URL: "https://proj.supabase.co/",
  SUPABASE_SERVICE_ROLE_KEY: "k".repeat(32),
  OWNER_PANEL_ORIGINS: "https://panel.example",
  MEDIA_PUBLIC_BASE: "https://media.mimbri.com",
};
const T = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const ctx: OwnerContext = {
  userId: "u1",
  email: "a@b.co",
  tenantId: T,
  tenantName: "Panadería Sol",
  tenantSlug: "panaderia-sol",
  currency: "USD",
  timezone: "America/Guayaquil",
  readOnly: false,
};
const photo = (tenant: string, file = "1-abc.jpg") =>
  `https://proj.supabase.co/storage/v1/object/public/catalog-photos/${tenant}/${file}`;
const INPUT: ProductInput = {
  name: "Pan de yuca",
  priceMinor: 250,
  salePriceMinor: null,
  lowStockAlert: null,
  category: "Pan",
  description: "Recién hecho",
  options: { tamaño: ["chico"] },
  imageUrls: [photo(T)],
  imageColors: {},
  active: true,
  expectedUpdatedAt: null,
};
const UPDATED = "2026-11-10T22:16:32.123456+00:00";

afterEach(() => vi.restoreAllMocks());

async function failure(p: Promise<unknown>): Promise<ApiError> {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ApiError);
    return e as ApiError;
  }
  throw new Error("expected a rejection");
}

function rpcBody(call: { init: RequestInit | undefined }) {
  return JSON.parse(String(call.init?.body)) as Record<string, unknown>;
}

describe("listCatalog", () => {
  it("reads only this business, by name, and maps the rows", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse([
        {
          sku: "PAN-001",
          name: "Pan",
          price_minor: 250,
          currency: "USD",
          category: "Pan",
          description: null,
          options: { tamaño: ["chico"], raro: 5 },
          image_url: null,
          image_urls: [],
          active: true,
          stock: null,
          updated_at: "2026-11-10T10:00:00.000001+00:00",
        },
        {
          sku: "ROPA-001",
          name: "Camisa",
          price_minor: 1000,
          sale_price_minor: 800,
          low_stock_alert: 3,
          currency: "USD",
          category: null,
          description: "Lino",
          options: {},
          image_url: "https://x/y.jpg",
          active: false,
          stock: 0,
          updated_at: "2026-11-10T12:00:00.5+00:00",
        },
      ]),
    );
    const out = await listCatalog(env, ctx, fetchImpl);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain("/rest/v1/catalog_items?");
    expect(calls[0]!.url).toContain(`tenant_id=eq.${T}`);
    expect(calls[0]!.url).toContain("order=name.asc");
    expect(out.products[0]).toEqual({
      sku: "PAN-001",
      name: "Pan",
      priceMinor: 250,
      currency: "USD",
      category: "Pan",
      description: "",
      options: { tamaño: ["chico"] },
      imageUrl: "",
      imageUrls: [],
      imageColors: {},
      active: true,
      stock: null,
      optionStock: null,
      salePriceMinor: null,
      lowStockAlert: null,
      updatedAt: "2026-11-10T10:00:00.000001+00:00",
    });
    expect(out.products[1]).toMatchObject({
      salePriceMinor: 800,
      lowStockAlert: 3,
      category: null,
      stock: 0,
      active: false,
      imageUrl: "https://x/y.jpg",
      imageUrls: ["https://x/y.jpg"],
    });
    expect(out.updatedAt).toBe("2026-11-10T12:00:00.5+00:00");
  });

  it("listCatalog asks for image_colors and maps it into imageColors ({} when absent)", async () => {
    const photo = "https://x/n.jpg";
    const base = {
      sku: "CAM-001",
      name: "Camiseta",
      price_minor: 1000,
      currency: "USD",
      category: "Ropa",
      description: "",
      options: { Opciones: ["S"], Colores: ["Negro", "Rojo"] },
      image_url: null,
      image_urls: [photo],
      active: true,
      stock: 4,
      option_stock: { "Negro|S": 3, "Rojo|S": 1 },
      updated_at: "2026-11-10T10:00:00.000001+00:00",
    };
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse([
        { ...base, image_colors: { [photo]: "Negro", raro: 5 } },
        { ...base, sku: "CAM-002", image_colors: null },
        { ...base, sku: "CAM-003" },
      ]),
    );
    const out = await listCatalog(env, ctx, fetchImpl);
    expect(decodeURIComponent(calls[0]!.url)).toContain("image_colors");
    expect(out.products.map((p) => p.imageColors)).toEqual([
      { [photo]: "Negro" },
      {},
      {},
    ]);
    expect(out.products[0]!.optionStock).toEqual({
      "Negro|S": 3,
      "Rojo|S": 1,
    });
  });

  it("listCatalog maps image_urls into imageUrls and keeps imageUrl as the cover", async () => {
    const row = {
      sku: "GOR-001",
      name: "Gorra",
      price_minor: 500,
      currency: "USD",
      category: "Gorras",
      description: null,
      options: {},
      image_url: "https://x/a.jpg",
      image_urls: ["https://x/a.jpg", "https://x/b.jpg"],
      active: true,
      stock: null,
      updated_at: "2026-11-10T10:00:00.000001+00:00",
    };
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse([row]));
    const out = await listCatalog(env, ctx, fetchImpl);
    expect(calls[0]!.url).toContain("image_urls");
    expect(out.products[0]).toMatchObject({
      category: "Gorras",
      imageUrl: "https://x/a.jpg",
      imageUrls: ["https://x/a.jpg", "https://x/b.jpg"],
    });
  });

  it("listCatalog maps option_stock (the amount per size)", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse([
        {
          sku: "ROPA-001",
          name: "Camiseta",
          price_minor: 1000,
          currency: "USD",
          category: "Ropa",
          description: null,
          options: { Opciones: ["S", "M", "L"] },
          image_url: null,
          image_urls: [],
          active: true,
          stock: 5,
          option_stock: { S: 3, M: 2, L: 0, raro: "x" },
          updated_at: UPDATED,
        },
      ]),
    );
    const out = await listCatalog(env, ctx, fetchImpl);
    expect(calls[0]!.url).toContain("option_stock");
    expect(out.products[0]!.optionStock).toEqual({ S: 3, M: 2, L: 0 });
  });

  it("an empty catalog has updatedAt null", async () => {
    const { fetchImpl } = fakeFetch(() => jsonResponse([]));
    expect(await listCatalog(env, ctx, fetchImpl)).toEqual({
      products: [],
      updatedAt: null,
    });
  });
});

describe("createProduct", () => {
  it("without sku makes ONE call to save_catalog_item with an empty sku (it generates it itself)", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse({ status: "saved", sku: "PAN-001", updated_at: UPDATED }),
    );
    const out = await createProduct(
      env,
      ctx,
      { ...INPUT, stock: 7 },
      fetchImpl,
    );
    expect(out).toEqual({
      status: "saved",
      sku: "PAN-001",
      updatedAt: UPDATED,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(
      "https://proj.supabase.co/rest/v1/rpc/save_catalog_item",
    );
    expect(rpcBody(calls[0]!)).toEqual({
      p_tenant: T,
      p_sku: null,
      p_name: "Pan de yuca",
      p_price_minor: 250,
      p_currency: "USD",
      p_category: "Pan",
      p_description: "Recién hecho",
      p_options: { tamaño: ["chico"] },
      p_image_url: INPUT.imageUrls[0],
      p_image_urls: INPUT.imageUrls,
      p_active: true,
      p_stock: 7,
      p_expected_updated_at: null,
      p_clear_stock: false,
      p_option_stock: null,
      p_clear_option_stock: false,
      p_sale_price_minor: null,
      p_low_stock_alert: null,
      p_image_colors: {},
    });
  });

  it("sends the sale price to the database", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse({ status: "saved", sku: "PAN-001", updated_at: UPDATED }),
    );
    await createProduct(env, ctx, { ...INPUT, salePriceMinor: 200 }, fetchImpl);
    expect(rpcBody(calls[0]!)["p_sale_price_minor"]).toBe(200);
  });

  it("sends the colors, the amount per color and size, and the photo of each color", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse({ status: "saved", sku: "PAN-001", updated_at: UPDATED }),
    );
    const photo = INPUT.imageUrls[0]!;
    await createProduct(
      env,
      ctx,
      {
        ...INPUT,
        options: { Opciones: ["S"], Colores: ["Negro", "Rojo"] },
        optionStock: { "Negro|S": 3, "Rojo|S": 1 },
        imageColors: { [photo]: "Rojo" },
      },
      fetchImpl,
    );
    const body = rpcBody(calls[0]!);
    expect(body["p_options"]).toEqual({
      Opciones: ["S"],
      Colores: ["Negro", "Rojo"],
    });
    expect(body["p_option_stock"]).toEqual({ "Negro|S": 3, "Rojo|S": 1 });
    expect(body["p_image_colors"]).toEqual({ [photo]: "Rojo" });
  });

  it("always sends p_image_colors (leaving it out would erase the photos of each color)", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse({ status: "saved", sku: "PAN-001", updated_at: UPDATED }),
    );
    await updateProduct(
      env,
      ctx,
      "PAN-001",
      { ...INPUT, expectedUpdatedAt: UPDATED },
      fetchImpl,
    );
    expect(rpcBody(calls[0]!)).toHaveProperty("p_image_colors", {});
  });

  it("sends the low stock alert to the database", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse({ status: "saved", sku: "PAN-001", updated_at: UPDATED }),
    );
    await createProduct(env, ctx, { ...INPUT, lowStockAlert: 3 }, fetchImpl);
    expect(rpcBody(calls[0]!)["p_low_stock_alert"]).toBe(3);
  });

  it("creating with optionStock null never asks the database to clear sizes", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse({ status: "saved", sku: "PAN-001", updated_at: UPDATED }),
    );
    await createProduct(
      env,
      ctx,
      { ...INPUT, optionStock: null, stock: null },
      fetchImpl,
    );
    expect(rpcBody(calls[0]!)["p_clear_option_stock"]).toBe(false);
  });

  it("with a sku sends it, and never an expected updated_at", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse({ status: "saved", sku: "mi-sku", updated_at: UPDATED }),
    );
    await createProduct(
      env,
      ctx,
      { ...INPUT, sku: "mi-sku", expectedUpdatedAt: UPDATED },
      fetchImpl,
    );
    expect(rpcBody(calls[0]!)).toMatchObject({
      p_sku: "mi-sku",
      p_expected_updated_at: null,
    });
  });

  it("sku_in_use → 409 sku_in_use", async () => {
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse({ status: "sku_in_use", sku: "PAN-001" }),
    );
    const err = await failure(
      createProduct(env, ctx, { ...INPUT, sku: "PAN-001" }, fetchImpl),
    );
    expect([err.code, err.status]).toEqual(["sku_in_use", 409]);
  });

  it("sends p_image_urls and p_image_url = the first one", async () => {
    const urls = [photo(T, "a.jpg"), photo(T, "b.jpg")];
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse({ status: "saved", sku: "PAN-001", updated_at: UPDATED }),
    );
    await createProduct(env, ctx, { ...INPUT, imageUrls: urls }, fetchImpl);
    expect(rpcBody(calls[0]!)).toMatchObject({
      p_image_url: urls[0],
      p_image_urls: urls,
    });
  });

  it("refuses if ANY photo is outside this business folder, with NO call", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse({}));
    const err = await failure(
      createProduct(
        env,
        ctx,
        { ...INPUT, imageUrls: [photo(T), photo(OTHER)] },
        fetchImpl,
      ),
    );
    expect([err.code, err.status]).toEqual(["photo_path_invalid", 400]);
    expect(calls).toHaveLength(0);
  });

  it("accepts R2 photos of this business next to Supabase ones", async () => {
    const urls = [
      `https://media.mimbri.com/${T}/1700000000000-abc123-800.webp`,
      photo(T, "a.jpg"),
      `https://media.mimbri.com/${T}/1700000000001-def456-800.jpg`,
    ];
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse({ status: "saved", sku: "PAN-001", updated_at: UPDATED }),
    );
    await createProduct(env, ctx, { ...INPUT, imageUrls: urls }, fetchImpl);
    expect(rpcBody(calls[0]!)).toMatchObject({ p_image_urls: urls });
  });

  it("an R2 photo of another business, with .., params or another domain → 400 photo_path_invalid and NO call", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse({}));
    for (const imageUrl of [
      `https://media.mimbri.com/${OTHER}/1-a-800.webp`,
      `https://media.mimbri.com/${T}/../${OTHER}/1-a-800.webp`,
      `https://media.mimbri.com/${T}/1-a-800.webp?x=1`,
      `https://media.mimbri.com/${T}/1-a-800.webp#x`,
      `https://evil.example/${T}/1-a-800.webp`,
      `https://media.mimbri.com/${T}/1-a-400.webp`,
    ]) {
      const err = await failure(
        createProduct(env, ctx, { ...INPUT, imageUrls: [imageUrl] }, fetchImpl),
      );
      expect([err.code, err.status]).toEqual(["photo_path_invalid", 400]);
    }
    expect(calls).toHaveLength(0);
  });

  it("a photo of another business → 400 photo_path_invalid and NO call", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse({}));
    for (const imageUrl of [
      photo(OTHER),
      photo(`${T}/../${OTHER}`),
      `https://evil.example/storage/v1/object/public/catalog-photos/${T}/a.jpg`,
      photo(T, "a.jpg?x=1"),
      photo(T, "a b.jpg"),
      `${photo(T, "")}`,
      "https://x.invalid/a.jpg",
    ]) {
      const err = await failure(
        createProduct(env, ctx, { ...INPUT, imageUrls: [imageUrl] }, fetchImpl),
      );
      expect([err.code, err.status]).toEqual(["photo_path_invalid", 400]);
    }
    expect(calls).toHaveLength(0);
  });

  it("a read-only business → 403 tenant_read_only and NO call", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse({}));
    const err = await failure(
      createProduct(env, { ...ctx, readOnly: true }, INPUT, fetchImpl),
    );
    expect([err.code, err.status]).toEqual(["tenant_read_only", 403]);
    expect(calls).toHaveLength(0);
  });

  it("a database failure → 503 service_unavailable", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { fetchImpl } = fakeFetch(() => jsonResponse({ message: "x" }, 500));
    const err = await failure(createProduct(env, ctx, INPUT, fetchImpl));
    expect([err.code, err.status]).toEqual(["service_unavailable", 503]);
  });
});

describe("updateProduct", () => {
  const edit = { ...INPUT, expectedUpdatedAt: UPDATED };

  it("passes the expected updated_at untouched and the sku from the URL", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse({
        status: "saved",
        sku: "PAN-001",
        updated_at: "2026-11-10T23:00:00.000007+00:00",
      }),
    );
    const out = await updateProduct(
      env,
      ctx,
      "PAN-001",
      { ...edit, sku: "OTRO-9" },
      fetchImpl,
    );
    expect(out).toEqual({
      status: "saved",
      sku: "PAN-001",
      updatedAt: "2026-11-10T23:00:00.000007+00:00",
    });
    expect(rpcBody(calls[0]!)).toMatchObject({
      p_sku: "PAN-001",
      p_expected_updated_at: UPDATED,
    });
  });

  it("deletes the files listed in removed_image_urls", async () => {
    const old = photo(T, "old.jpg");
    const { fetchImpl, calls } = fakeFetch(({ url }) =>
      url.includes("/rpc/save_catalog_item")
        ? jsonResponse({
            status: "saved",
            sku: "PAN-001",
            updated_at: UPDATED,
            removed_image_urls: [old],
          })
        : jsonResponse([]),
    );
    const out = await updateProduct(env, ctx, "PAN-001", edit, fetchImpl);
    expect(out.status).toBe("saved");
    expect(calls).toHaveLength(2);
    expect(calls[1]!.url).toBe(
      "https://proj.supabase.co/storage/v1/object/catalog-photos",
    );
    expect(calls[1]!.init?.method).toBe("DELETE");
    expect(JSON.parse(String(calls[1]!.init?.body))).toEqual({
      prefixes: [`${T}/old.jpg`],
    });
  });

  it("does not delete files the database did not list", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse({
        status: "saved",
        sku: "PAN-001",
        updated_at: UPDATED,
        removed_image_urls: [],
      }),
    );
    await updateProduct(env, ctx, "PAN-001", edit, fetchImpl);
    expect(calls).toHaveLength(1);
  });

  it("a failed file delete still answers saved and is logged", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { fetchImpl } = fakeFetch(({ url }) =>
      url.includes("/rpc/save_catalog_item")
        ? jsonResponse({
            status: "saved",
            sku: "PAN-001",
            updated_at: UPDATED,
            removed_image_urls: [photo(T, "old.jpg")],
          })
        : jsonResponse({}, 500),
    );
    const out = await updateProduct(env, ctx, "PAN-001", edit, fetchImpl);
    expect(out.status).toBe("saved");
    expect(log).toHaveBeenCalledWith("[owner-api]", "photo_delete_status_500");
  });

  it("stock: absent leaves it alone, null clears it, a number sets it", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse({ status: "saved", sku: "PAN-001", updated_at: UPDATED }),
    );
    await updateProduct(env, ctx, "PAN-001", edit, fetchImpl);
    await updateProduct(
      env,
      ctx,
      "PAN-001",
      { ...edit, stock: null },
      fetchImpl,
    );
    await updateProduct(env, ctx, "PAN-001", { ...edit, stock: 4 }, fetchImpl);
    expect(
      calls.map((c) => [rpcBody(c)["p_stock"], rpcBody(c)["p_clear_stock"]]),
    ).toEqual([
      [null, false],
      [null, true],
      [4, false],
    ]);
  });

  it("option stock: absent leaves it, a map sets it, null goes back to one amount", async () => {
    const { fetchImpl, calls } = fakeFetch(() =>
      jsonResponse({ status: "saved", sku: "PAN-001", updated_at: UPDATED }),
    );
    await updateProduct(env, ctx, "PAN-001", edit, fetchImpl);
    await updateProduct(
      env,
      ctx,
      "PAN-001",
      { ...edit, optionStock: { chico: 2 } },
      fetchImpl,
    );
    await updateProduct(
      env,
      ctx,
      "PAN-001",
      { ...edit, optionStock: null, stock: 5 },
      fetchImpl,
    );
    expect(
      calls.map((c) => [
        rpcBody(c)["p_option_stock"],
        rpcBody(c)["p_clear_option_stock"],
      ]),
    ).toEqual([
      [null, false],
      [{ chico: 2 }, false],
      [null, true],
    ]);
  });

  it("option_stock_mismatch → 400 invalid_product on option_stock", async () => {
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse({ status: "option_stock_mismatch", sku: "PAN-001" }),
    );
    const err = await failure(
      updateProduct(env, ctx, "PAN-001", edit, fetchImpl),
    );
    expect([err.code, err.status, err.field]).toEqual([
      "invalid_product",
      400,
      "option_stock",
    ]);
  });

  it("image_colors_mismatch → 400 invalid_product on photo", async () => {
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse({ status: "image_colors_mismatch", sku: "PAN-001" }),
    );
    const err = await failure(
      updateProduct(env, ctx, "PAN-001", edit, fetchImpl),
    );
    expect([err.code, err.status, err.field]).toEqual([
      "invalid_product",
      400,
      "photo",
    ]);
  });

  it("changed → 409 catalog_changed; not_found → 404 product_not_found", async () => {
    let status = "changed";
    const { fetchImpl } = fakeFetch(() =>
      jsonResponse({ status, sku: "PAN-001" }),
    );
    const changed = await failure(
      updateProduct(env, ctx, "PAN-001", edit, fetchImpl),
    );
    expect([changed.code, changed.status]).toEqual(["catalog_changed", 409]);
    status = "not_found";
    const missing = await failure(
      updateProduct(env, ctx, "PAN-001", edit, fetchImpl),
    );
    expect([missing.code, missing.status]).toEqual(["product_not_found", 404]);
  });

  it("without expectedUpdatedAt → 400 invalid_body and NO call", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse({}));
    const err = await failure(
      updateProduct(env, ctx, "PAN-001", INPUT, fetchImpl),
    );
    expect([err.code, err.status]).toEqual(["invalid_body", 400]);
    expect(calls).toHaveLength(0);
  });

  it("another business's photo and read-only are refused with NO call", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse({}));
    const a = await failure(
      updateProduct(
        env,
        ctx,
        "PAN-001",
        { ...edit, imageUrls: [photo(OTHER)] },
        fetchImpl,
      ),
    );
    const b = await failure(
      updateProduct(
        env,
        { ...ctx, readOnly: true },
        "PAN-001",
        edit,
        fetchImpl,
      ),
    );
    expect([a.code, b.code]).toEqual([
      "photo_path_invalid",
      "tenant_read_only",
    ]);
    expect(calls).toHaveLength(0);
  });
});

describe("deleteProduct", () => {
  function answer(status: string, removed: string[] = []) {
    return fakeFetch(({ url }) =>
      url.includes("/rpc/delete_catalog_item")
        ? jsonResponse({ status, removed_image_urls: removed })
        : new Response(null, { status: 200 }),
    );
  }

  it("calls delete_catalog_item once and removes its files", async () => {
    const { fetchImpl, calls } = answer("deleted", [photo(T, "a.jpg")]);
    expect(await deleteProduct(env, ctx, "PAN-001", fetchImpl)).toEqual({
      status: "deleted",
    });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toBe(
      "https://proj.supabase.co/rest/v1/rpc/delete_catalog_item",
    );
    expect(rpcBody(calls[0]!)).toEqual({ p_tenant: T, p_sku: "PAN-001" });
    expect(JSON.parse(String(calls[1]!.init?.body))).toEqual({
      prefixes: [`${T}/a.jpg`],
    });
  });

  it("archived (it has orders) keeps its photos: no call to Storage", async () => {
    const { fetchImpl, calls } = answer("archived");
    expect(await deleteProduct(env, ctx, "PAN-001", fetchImpl)).toEqual({
      status: "archived",
    });
    expect(calls).toHaveLength(1);
  });

  it("not_found → 404 product_not_found", async () => {
    const { fetchImpl } = answer("not_found");
    const err = await failure(deleteProduct(env, ctx, "PAN-001", fetchImpl));
    expect([err.code, err.status]).toEqual(["product_not_found", 404]);
  });

  it("a read-only business → 403 and NO call", async () => {
    const { fetchImpl, calls } = answer("deleted");
    const err = await failure(
      deleteProduct(env, { ...ctx, readOnly: true }, "PAN-001", fetchImpl),
    );
    expect(err.code).toBe("tenant_read_only");
    expect(calls).toHaveLength(0);
  });
});
