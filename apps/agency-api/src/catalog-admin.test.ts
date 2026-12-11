import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createTenantR2PhotoUpload,
  deleteProducts,
  importCatalog,
  listTenantCatalog,
  parseDeleteRequest,
  parseImport,
  parsePhotoRequest,
} from "./catalog-admin.js";
import { fakeEnv } from "./fake-supabase.js";
import { ApiError } from "./http-errors.js";
import worker from "./index.js";

const T = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const BASE = `https://x.supabase.co/storage/v1/object/public/catalog-photos`;
const PHOTO = `${BASE}/${T}/a.jpg`;
const MEDIA = "https://media.mimbri.com";
const r2Env = {
  ...fakeEnv,
  MEDIA_PUBLIC_BASE: MEDIA,
  R2_ACCOUNT_ID: "a".repeat(32),
  R2_ACCESS_KEY_ID: "w".repeat(32),
  R2_SECRET_ACCESS_KEY: "w".repeat(40),
} as typeof fakeEnv;
/** `r2Env` sin una de sus claves (un secreto que falta). */
function withoutKey(name: string): typeof r2Env {
  const copy: Record<string, unknown> = { ...r2Env };
  delete copy[name];
  return copy as unknown as typeof r2Env;
}
const R2_REQUEST = {
  sizes: { 400: 30_000, 800: 100_000, 1600: 300_000 },
  format: "webp",
} as const;

function body(over: Record<string, unknown> = {}) {
  return {
    name: "Camisa",
    priceMinor: 350,
    category: "Ropa",
    imageUrls: [PHOTO],
    stock: null,
    optionStock: null,
    ...over,
  };
}

type Call = { method: string; target: string; body: unknown };

function stub(handler: (u: URL, init?: RequestInit) => Response) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = new URL(String(url));
      calls.push({
        method: init?.method ?? "GET",
        target: u.pathname + u.search,
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return handler(u, init);
    }),
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

function failure(fn: () => unknown): ApiError {
  try {
    fn();
  } catch (e) {
    return e as ApiError;
  }
  throw new Error("did not throw");
}

describe("parseImport", () => {
  it("acepta filas y por defecto no es «solo revisar»", () => {
    const out = parseImport({ rows: [body()] });
    expect(out.dryRun).toBe(false);
    expect(out.rows).toHaveLength(1);
    expect(parseImport({ rows: [body()], dryRun: true }).dryRun).toBe(true);
  });
  it("rechaza más de 200 filas", () => {
    const err = failure(() =>
      parseImport({ rows: Array.from({ length: 201 }, () => body()) }),
    );
    expect([err.code, err.status]).toEqual(["too_many_rows", 400]);
  });
  it("rechaza un cuerpo que no es un objeto, sin filas o con filas que no son lista", () => {
    for (const raw of [null, [], "x", {}, { rows: [] }, { rows: "x" }]) {
      expect(failure(() => parseImport(raw)).code).toBe("invalid_body");
    }
  });
  it("dice qué fila y qué campo falló", () => {
    const err = failure(() =>
      parseImport({ rows: [body(), body({ name: "" })] }),
    );
    expect(err.code).toBe("invalid_product");
    expect(err.where).toEqual({ row: 2, field: "name" });
  });
});

describe("importCatalog", () => {
  const okAnswer = {
    status: "ok",
    dry_run: false,
    counts: { created: 1, updated: 0, unchanged: 0 },
    rows: [{ row: 1, sku: "ROPA-001", status: "created" }],
    removed_image_urls: [],
  };

  it("rechaza una foto de otro negocio sin llamar a Supabase", async () => {
    const calls = stub(() => Response.json(okAnswer));
    const input = parseImport({
      rows: [body(), body({ imageUrls: [`${BASE}/${OTHER}/a.jpg`] })],
    });
    await expect(importCatalog(fakeEnv, T, input)).rejects.toMatchObject({
      code: "photo_path_invalid",
      where: { row: 2 },
    });
    expect(calls).toHaveLength(0);
  });
  it("rechaza una foto con .. o de otro sitio", async () => {
    const calls = stub(() => Response.json(okAnswer));
    for (const url of [
      `${BASE}/${T}/..%2Fx.jpg`,
      `${BASE}/${T}/../${OTHER}/a.jpg`,
      "https://evil.example/a.jpg",
    ]) {
      const input = parseImport({ rows: [body({ imageUrls: [url] })] });
      await expect(importCatalog(fakeEnv, T, input)).rejects.toMatchObject({
        code: "photo_path_invalid",
      });
    }
    expect(calls).toHaveLength(0);
  });
  it("acepta fotos de R2 del negocio y de Supabase del negocio", async () => {
    const calls = stub(() => Response.json(okAnswer));
    const r2 = `${MEDIA}/${T}/1700000000000-abc123-800.webp`;
    const input = parseImport({ rows: [body({ imageUrls: [r2, PHOTO] })] });
    await importCatalog(r2Env, T, input);
    expect(calls).toHaveLength(1);
  });
  it("rechaza fotos de R2 de otro negocio, con .., parámetros u otro dominio", async () => {
    const calls = stub(() => Response.json(okAnswer));
    for (const url of [
      `${MEDIA}/${OTHER}/1-a-800.webp`,
      `${MEDIA}/${T}/../${OTHER}/1-a-800.webp`,
      `${MEDIA}/${T}/1-a-800.webp?x=1`,
      `${MEDIA}/${T}/1-a-800.webp#x`,
      `https://evil.example/${T}/1-a-800.webp`,
      `${MEDIA}/${T}/1-a-400.webp`,
    ]) {
      const input = parseImport({ rows: [body({ imageUrls: [url] })] });
      await expect(importCatalog(r2Env, T, input)).rejects.toMatchObject({
        code: "photo_path_invalid",
      });
    }
    expect(calls).toHaveLength(0);
  });
  it("manda las filas a import_catalog_items con los nombres de la base", async () => {
    const calls = stub(() => Response.json(okAnswer));
    const input = parseImport({
      dryRun: true,
      rows: [
        body({
          sku: "cam-1",
          options: { Opciones: ["S", "M"] },
          stock: undefined,
          optionStock: { S: 3, M: 2 },
          description: "Lisa",
        }),
      ],
    });
    await importCatalog(fakeEnv, T, input);
    expect(calls[0]?.target).toBe("/rest/v1/rpc/import_catalog_items");
    expect(calls[0]?.body).toEqual({
      p_tenant: T,
      p_dry_run: true,
      p_rows: [
        {
          sku: "CAM-1",
          name: "Camisa",
          price_minor: 350,
          category: "Ropa",
          description: "Lisa",
          options: { Opciones: ["S", "M"] },
          image_urls: [PHOTO],
          active: true,
          stock: null,
          option_stock: { S: 3, M: 2 },
        },
      ],
    });
  });
  it("manda oferta, aviso y fotos por color solo cuando vienen", async () => {
    const calls = stub(() => Response.json(okAnswer));
    const second = `${BASE}/${T}/b.jpg`;
    const input = parseImport({
      rows: [
        body({
          options: { Colores: ["Negro", "Rojo"] },
          imageUrls: [PHOTO, second],
          salePriceMinor: 300,
          lowStockAlert: 2,
          imageColors: { [second]: "Rojo" },
        }),
        body({ sku: "X-1", salePriceMinor: null }),
      ],
    });
    await importCatalog(fakeEnv, T, input);
    const rows = (calls[0]?.body as { p_rows: Record<string, unknown>[] })
      .p_rows;
    expect(rows[0]).toMatchObject({
      sale_price_minor: 300,
      low_stock_alert: 2,
      image_colors: { [second]: "Rojo" },
    });
    // Mandar null a propósito quita la oferta; lo que no vino no se manda.
    expect(rows[1]).toHaveProperty("sale_price_minor", null);
    expect(rows[1]).not.toHaveProperty("low_stock_alert");
    expect(rows[1]).not.toHaveProperty("image_colors");
  });
  it("no manda las claves nuevas si la fila no las trae", async () => {
    const calls = stub(() => Response.json(okAnswer));
    await importCatalog(fakeEnv, T, parseImport({ rows: [body()] }));
    const row = (calls[0]?.body as { p_rows: Record<string, unknown>[] })
      .p_rows[0];
    for (const k of ["sale_price_minor", "low_stock_alert", "image_colors"]) {
      expect(row).not.toHaveProperty(k);
    }
  });
  it("rechaza una oferta igual o mayor al precio, con el número de fila", () => {
    const err = failure(() =>
      parseImport({ rows: [body(), body({ salePriceMinor: 350 })] }),
    );
    expect(err).toMatchObject({
      code: "invalid_product",
      status: 400,
      where: { row: 2, field: "sale_price" },
    });
  });
  it("rechaza una foto por color que no es una de las fotos de la fila", () => {
    const err = failure(() =>
      parseImport({
        rows: [
          body({
            options: { Colores: ["Negro"] },
            imageColors: { [`${BASE}/${T}/otra.jpg`]: "Negro" },
          }),
        ],
      }),
    );
    expect(err.status).toBe(400);
  });
  it("devuelve «rejected» como respuesta normal", async () => {
    stub(() =>
      Response.json({
        ...okAnswer,
        status: "rejected",
        rows: [{ row: 1, status: "error", error: "invalid_row" }],
      }),
    );
    const out = await importCatalog(
      fakeEnv,
      T,
      parseImport({ rows: [body()] }),
    );
    expect(out.status).toBe("rejected");
    expect(out.rows[0]).toEqual({
      row: 1,
      status: "error",
      error: "invalid_row",
    });
  });
  it("borra del bucket las fotos que la base dice que ya nadie usa", async () => {
    const calls = stub((u) =>
      u.pathname.startsWith("/rest/v1/rpc/")
        ? Response.json({
            ...okAnswer,
            removed_image_urls: [
              `${BASE}/${T}/old.jpg`,
              `${BASE}/${OTHER}/no.jpg`,
            ],
          })
        : Response.json([]),
    );
    await importCatalog(fakeEnv, T, parseImport({ rows: [body()] }));
    const del = calls.find((c) => c.method === "DELETE");
    expect(del?.target).toBe("/storage/v1/object/catalog-photos");
    expect(del?.body).toEqual({ prefixes: [`${T}/old.jpg`] });
  });
  it("borra de R2 las tres versiones de las fotos de R2 que nadie usa, sin tocar otro negocio", async () => {
    const del = vi.fn(async () => undefined);
    const env = { ...r2Env, MEDIA: { delete: del } } as unknown as typeof r2Env;
    const calls = stub((u) =>
      u.pathname.startsWith("/rest/v1/rpc/")
        ? Response.json({
            ...okAnswer,
            removed_image_urls: [
              `${MEDIA}/${T}/1-a-800.webp`,
              `${MEDIA}/${OTHER}/2-b-800.webp`,
              `${BASE}/${T}/old.jpg`,
            ],
          })
        : Response.json([]),
    );
    await importCatalog(env, T, parseImport({ rows: [body()] }));
    expect(del).toHaveBeenCalledTimes(1);
    expect(del).toHaveBeenCalledWith([
      `${T}/1-a-400.webp`,
      `${T}/1-a-800.webp`,
      `${T}/1-a-1600.webp`,
    ]);
    const sb = calls.find((c) => c.method === "DELETE");
    expect(sb?.body).toEqual({ prefixes: [`${T}/old.jpg`] });
  });
  it("si R2 falla, la importación sigue y solo se anota", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const env = {
      ...r2Env,
      MEDIA: {
        delete: async () => {
          throw new Error("boom");
        },
      },
    } as unknown as typeof r2Env;
    stub((u) =>
      u.pathname.startsWith("/rest/v1/rpc/")
        ? Response.json({
            ...okAnswer,
            removed_image_urls: [`${MEDIA}/${T}/1-a-800.webp`],
          })
        : Response.json([]),
    );
    const out = await importCatalog(env, T, parseImport({ rows: [body()] }));
    expect(out.status).not.toBe("rejected");
    expect(log).toHaveBeenCalledWith("[agency-api]", "photo_delete_r2_failed");
  });
  it("un negocio que no existe es 404 tenant_not_found", async () => {
    stub(() =>
      Response.json(
        { message: "import_catalog_items: tenant not found" },
        { status: 400 },
      ),
    );
    await expect(
      importCatalog(fakeEnv, T, parseImport({ rows: [body()] })),
    ).rejects.toMatchObject({ code: "tenant_not_found", status: 404 });
  });
  it("un fallo de la base no se describe al llamante", async () => {
    stub(() => new Response("boom", { status: 500 }));
    const err = await importCatalog(
      fakeEnv,
      T,
      parseImport({ rows: [body()] }),
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(ApiError);
  });
});

describe("parseDeleteRequest", () => {
  it("acepta una lista de SKU", () => {
    expect(parseDeleteRequest({ skus: ["A", "B"] })).toEqual(["A", "B"]);
  });
  it.each([
    [{}],
    [{ skus: [] }],
    [{ skus: "A" }],
    [{ skus: ["A", 3] }],
    [{ skus: ["A", ""] }],
    [null],
  ])("%j es invalid_body", (raw) => {
    expect(failure(() => parseDeleteRequest(raw))).toMatchObject({
      code: "invalid_body",
      status: 400,
    });
  });
  it("201 SKU es too_many_skus", () => {
    const skus = Array.from({ length: 201 }, (_, i) => `S${i}`);
    expect(failure(() => parseDeleteRequest({ skus }))).toMatchObject({
      code: "too_many_skus",
      status: 400,
    });
  });
  it("200 SKU pasan", () => {
    const skus = Array.from({ length: 200 }, (_, i) => `S${i}`);
    expect(parseDeleteRequest({ skus })).toHaveLength(200);
  });
});

describe("deleteProducts", () => {
  const answer = {
    results: [
      { sku: "A", status: "deleted" },
      { sku: "B", status: "archived" },
      { sku: "C", status: "not_found" },
      { sku: "D", status: "deleted" },
    ],
    removed_image_urls: [`${BASE}/${T}/old.jpg`, `${BASE}/${OTHER}/no.jpg`],
  };
  it("hace una sola llamada a la base con el negocio de la URL y cuenta", async () => {
    const calls = stub((u) =>
      u.pathname.startsWith("/rest/v1/rpc/")
        ? Response.json(answer)
        : Response.json([]),
    );
    const out = await deleteProducts(fakeEnv, T, ["A", "B", "C", "D"]);
    expect(out).toEqual({ deleted: 2, archived: 1, not_found: 1 });
    const rpc = calls.filter((c) => c.target.startsWith("/rest/v1/rpc/"));
    expect(rpc).toHaveLength(1);
    expect(rpc[0]?.target).toBe("/rest/v1/rpc/delete_catalog_items");
    expect(rpc[0]?.body).toEqual({ p_tenant: T, p_skus: ["A", "B", "C", "D"] });
  });
  it("quita solo las fotos devueltas que son del negocio", async () => {
    const calls = stub((u) =>
      u.pathname.startsWith("/rest/v1/rpc/")
        ? Response.json(answer)
        : Response.json([]),
    );
    await deleteProducts(fakeEnv, T, ["A"]);
    const del = calls.find((c) => c.method === "DELETE");
    expect(del?.target).toBe("/storage/v1/object/catalog-photos");
    expect(del?.body).toEqual({ prefixes: [`${T}/old.jpg`] });
  });
  it("si Storage falla igual responde bien", async () => {
    stub((u) =>
      u.pathname.startsWith("/rest/v1/rpc/")
        ? Response.json(answer)
        : new Response("boom", { status: 500 }),
    );
    await expect(deleteProducts(fakeEnv, T, ["A"])).resolves.toMatchObject({
      deleted: 2,
    });
  });
  it("sin fotos que quitar no toca Storage", async () => {
    const calls = stub(() =>
      Response.json({ results: [], removed_image_urls: [] }),
    );
    await deleteProducts(fakeEnv, T, ["A"]);
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });
  it("un negocio que no existe o un fallo de la base no se describe", async () => {
    stub(() => new Response("boom", { status: 500 }));
    const err = await deleteProducts(fakeEnv, T, ["A"]).catch(
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(ApiError);
  });
});

describe("listTenantCatalog", () => {
  it("lee los productos del negocio y los devuelve con nombres del CRM", async () => {
    const calls = stub(() =>
      Response.json([
        {
          sku: "ROPA-001",
          name: "Camisa",
          price_minor: 350,
          category: "Ropa",
          description: null,
          options: { Opciones: ["S"] },
          image_urls: [PHOTO],
          image_url: PHOTO,
          active: true,
          stock: 3,
          option_stock: { S: 3 },
          updated_at: "2026-11-13T10:00:00.123456+00:00",
        },
      ]),
    );
    const out = await listTenantCatalog(fakeEnv, T);
    expect(calls[0]?.target).toContain(`tenant_id=eq.${T}`);
    expect(out.products[0]).toMatchObject({
      sku: "ROPA-001",
      priceMinor: 350,
      description: "",
      imageUrls: [PHOTO],
      stock: 3,
      optionStock: { S: 3 },
      salePriceMinor: null,
      lowStockAlert: null,
      imageColors: {},
    });
  });
  it("lee oferta, aviso de poco stock y fotos por color", async () => {
    stub(() =>
      Response.json([
        {
          sku: "ROPA-002",
          name: "Blusa",
          price_minor: 500,
          category: "Ropa",
          description: "",
          options: { Colores: ["Negro"] },
          image_urls: [PHOTO],
          image_url: PHOTO,
          active: true,
          stock: 3,
          option_stock: null,
          sale_price_minor: 400,
          low_stock_alert: 2,
          image_colors: { [PHOTO]: "Negro", roto: 7 },
          updated_at: "2026-11-13T10:00:00+00:00",
        },
      ]),
    );
    const out = await listTenantCatalog(fakeEnv, T);
    expect(out.products[0]).toMatchObject({
      salePriceMinor: 400,
      lowStockAlert: 2,
      imageColors: { [PHOTO]: "Negro" },
    });
  });
  it("pide las tres columnas nuevas a la base", async () => {
    const calls = stub(() => Response.json([]));
    await listTenantCatalog(fakeEnv, T);
    for (const c of ["sale_price_minor", "low_stock_alert", "image_colors"]) {
      expect(calls[0]?.target).toContain(c);
    }
  });
});

describe("parsePhotoRequest", () => {
  it("lee el contrato de R2", () => {
    expect(
      parsePhotoRequest({
        sizes: { "400": 1, "800": 2, "1600": 3 },
        format: "jpeg",
      }),
    ).toEqual({ sizes: { 400: 1, 800: 2, 1600: 3 }, format: "jpeg" });
  });
  it("400 invalid_body si el de R2 viene roto", () => {
    expect(() =>
      parsePhotoRequest({ sizes: { "400": 1 }, format: "webp" }),
    ).toThrow(expect.objectContaining({ code: "invalid_body" }));
  });
  it.each([
    ["{ sizeBytes } (contrato viejo)", { sizeBytes: 5 }],
    ["un objeto vacío", {}],
    ["nada", null],
  ])("410 upload_contract_outdated con %s", (_n, body) => {
    expect(() => parsePhotoRequest(body)).toThrow(
      expect.objectContaining({
        code: "upload_contract_outdated",
        status: 410,
      }),
    );
  });
});

describe("createTenantR2PhotoUpload", () => {
  const NOW = new Date("2026-11-20T00:00:00Z");

  it("da tres subidas firmadas dentro de la carpeta del negocio de la URL", async () => {
    const calls = stub(() => Response.json(5));
    const out = await createTenantR2PhotoUpload(r2Env, T, R2_REQUEST, NOW);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.body).toEqual({ p_tenant: T });
    expect(out.publicUrl).toMatch(
      new RegExp(`^${MEDIA}/${T}/[0-9]+-[a-z0-9]+-800\\.webp$`),
    );
    expect(out.uploads.map((u) => u.width)).toEqual([400, 800, 1600]);
    for (const u of out.uploads) {
      expect(new URL(u.uploadUrl).pathname).toMatch(
        new RegExp(`^/mimbri-media/${T}/[0-9]+-[a-z0-9]+-${u.width}\\.webp$`),
      );
      expect(u.headers["cache-control"]).toBe(
        "public, max-age=31536000, immutable",
      );
    }
  });
  it("usa .jpg con format jpeg", async () => {
    stub(() => Response.json(5));
    const out = await createTenantR2PhotoUpload(
      r2Env,
      T,
      { ...R2_REQUEST, format: "jpeg" },
      NOW,
    );
    expect(out.publicUrl.endsWith("-800.jpg")).toBe(true);
  });
  it.each([
    [{ 400: 60 * 1024 + 1, 800: 1, 1600: 1 }],
    [{ 400: 1, 800: 180 * 1024 + 1, 1600: 1 }],
    [{ 400: 1, 800: 1, 1600: 450 * 1024 + 1 }],
  ])("413 photo_too_large sin llamar a nadie (%j)", async (sizes) => {
    const calls = stub(() => Response.json(5));
    await expect(
      createTenantR2PhotoUpload(r2Env, T, { sizes, format: "webp" }, NOW),
    ).rejects.toMatchObject({ code: "photo_too_large", status: 413 });
    expect(calls).toHaveLength(0);
  });
  it("409 photo_quota_reached si no queda cupo", async () => {
    stub(() => Response.json(0));
    await expect(
      createTenantR2PhotoUpload(r2Env, T, R2_REQUEST, NOW),
    ).rejects.toMatchObject({ code: "photo_quota_reached", status: 409 });
  });
  it.each([
    ["MEDIA_PUBLIC_BASE"],
    ["R2_ACCOUNT_ID"],
    ["R2_ACCESS_KEY_ID"],
    ["R2_SECRET_ACCESS_KEY"],
  ])("503 service_unavailable sin filtrar nada si falta %s", async (name) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    stub(() => Response.json(5));
    const err = await createTenantR2PhotoUpload(
      withoutKey(name),
      T,
      R2_REQUEST,
      NOW,
    ).catch((e: unknown) => e);
    expect(err).toMatchObject({ code: "service_unavailable", status: 503 });
    expect(JSON.stringify(err)).not.toContain(name);
    expect(JSON.stringify(log.mock.calls)).not.toContain("w".repeat(32));
    log.mockRestore();
  });
});

describe("routes /tenants/:id/catalog", () => {
  const ORIGIN = "https://crm-agencia.pages.dev";
  const routeEnv = {
    ...fakeEnv,
    AGENCY_API_AUTH_MODE: "origin-only",
    AGENCY_DASHBOARD_ORIGINS: ORIGIN,
  } as typeof fakeEnv;
  const call = (
    method: string,
    path: string,
    body?: unknown,
    origin = ORIGIN,
    withEnv: typeof fakeEnv = routeEnv,
  ) =>
    worker.fetch(
      new Request(`https://api.example/tenants/${path}`, {
        method,
        headers: { "content-type": "application/json", origin },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      {
        ...withEnv,
        AGENCY_API_AUTH_MODE: "origin-only",
        AGENCY_DASHBOARD_ORIGINS: ORIGIN,
      } as typeof fakeEnv,
    );

  it("GET lista los productos del negocio", async () => {
    stub(() => Response.json([]));
    const res = await call("GET", `${T}/catalog`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ products: [] });
  });
  it("POST import con una fila mala da 400 con su fila y campo", async () => {
    stub(() => Response.json({}));
    const res = await call("POST", `${T}/catalog/import`, {
      rows: [body({ priceMinor: 0 })],
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: "invalid_product",
      row: 1,
      field: "price",
    });
  });
  it("POST import guarda y devuelve el resultado", async () => {
    stub((u) =>
      u.pathname.startsWith("/rest/v1/rpc/")
        ? Response.json({
            status: "ok",
            dry_run: false,
            counts: { created: 1, updated: 0, unchanged: 0 },
            rows: [{ row: 1, sku: "ROPA-001", status: "created" }],
            removed_image_urls: [],
          })
        : Response.json([]),
    );
    const res = await call("POST", `${T}/catalog/import`, { rows: [body()] });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { status: string }).status).toBe("ok");
  });
  it("POST delete borra y cuenta", async () => {
    const calls = stub((u) =>
      u.pathname.startsWith("/rest/v1/rpc/")
        ? Response.json({
            results: [{ sku: "A", status: "deleted" }],
            removed_image_urls: [],
          })
        : Response.json([]),
    );
    const res = await call("POST", `${T}/catalog/delete`, {
      skus: ["A"],
      p_tenant: OTHER,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: 1, archived: 0, not_found: 0 });
    expect(calls[0]?.body).toEqual({ p_tenant: T, p_skus: ["A"] });
  });
  it("POST delete con cuerpo malo es 400 invalid_body y con 201 too_many_skus", async () => {
    stub(() => Response.json({}));
    const bad = await call("POST", `${T}/catalog/delete`, { skus: [] });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: "invalid_body" });
    const many = await call("POST", `${T}/catalog/delete`, {
      skus: Array.from({ length: 201 }, (_, i) => `S${i}`),
    });
    expect(many.status).toBe(400);
    expect(await many.json()).toEqual({ error: "too_many_skus" });
  });
  it("POST photo-upload con el contrato viejo { sizeBytes } es 410 y no toca Supabase", async () => {
    const calls = stub(() => Response.json(3));
    const res = await call("POST", `${T}/catalog/photo-upload`, {
      sizeBytes: 1000,
    });
    expect(res.status).toBe(410);
    expect(await res.json()).toMatchObject({
      error: "upload_contract_outdated",
    });
    expect(calls).toHaveLength(0);
  });
  it("POST photo-upload con el contrato de R2 da tres subidas y usa el negocio de la URL", async () => {
    const calls = stub(() => Response.json(3));
    const res = await call(
      "POST",
      `${T}/catalog/photo-upload`,
      { ...R2_REQUEST, tenantId: OTHER, p_tenant: OTHER },
      undefined,
      r2Env,
    );
    expect(res.status).toBe(200);
    const out = (await res.json()) as {
      publicUrl: string;
      uploads: { width: number }[];
    };
    expect(out.publicUrl).toContain(`/${T}/`);
    expect(out.uploads).toHaveLength(3);
    expect(JSON.stringify(out)).not.toContain("w".repeat(40));
    expect(calls[0]!.body).toEqual({ p_tenant: T });
  });
  it("POST photo-upload con el contrato de R2 roto es 400", async () => {
    stub(() => Response.json(3));
    const res = await call(
      "POST",
      `${T}/catalog/photo-upload`,
      { sizes: { "400": 1 }, format: "webp" },
      undefined,
      r2Env,
    );
    expect(res.status).toBe(400);
  });
  it("POST photo-upload sin tamaños es 410", async () => {
    stub(() => Response.json(3));
    const res = await call("POST", `${T}/catalog/photo-upload`, {});
    expect(res.status).toBe(410);
  });
  it("con un origen que no es el del CRM da 401 y no toca Supabase", async () => {
    const calls = stub(() => Response.json([]));
    const res = await call(
      "GET",
      `${T}/catalog`,
      undefined,
      "https://evil.example",
    );
    expect(res.status).toBe(401);
    expect(calls).toHaveLength(0);
  });
  it("un id que no es UUID es 404", async () => {
    stub(() => Response.json([]));
    expect((await call("GET", "no-es-uuid/catalog")).status).toBe(404);
  });
});
