import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkAlta,
  confirmAlta,
  deleteProducts,
  deleteTenant,
  fetchDeleteSummary,
  fetchRestaurantCard,
  fetchTenantCatalog,
  importCatalog,
  requestR2PhotoUpload,
} from "./api";

afterEach(() => vi.unstubAllGlobals());

function stubFetch(status: number, body: unknown) {
  const fn = vi.fn(
    async (_url: string | URL | Request, _init?: RequestInit) =>
      new Response(JSON.stringify(body), { status }),
  );
  vi.stubGlobal("fetch", fn);
  return fn;
}

const VIEW = {
  checked_at: "2026-11-09T12:00:00.000Z",
  missing: 0,
  warn: 0,
  steps: [],
};

describe("checkAlta", () => {
  it("POSTs an empty body to the alta/check route and returns the view", async () => {
    const fn = stubFetch(200, VIEW);
    const view = await checkAlta("t-1");
    const [url, init] = fn.mock.calls[0]!;
    expect(String(url)).toMatch(/\/tenants\/t-1\/alta\/check$/);
    expect(init?.method).toBe("POST");
    expect(init?.body).toBe("{}");
    expect(view).toEqual(VIEW);
  });

  it("throws the error code the API answered", async () => {
    stubFetch(404, { error: "tenant_not_found" });
    await expect(checkAlta("t-1")).rejects.toThrow("tenant_not_found");
  });
});

describe("confirmAlta", () => {
  it("POSTs the item and the checked state to alta/confirm", async () => {
    const fn = stubFetch(200, VIEW);
    await confirmAlta("t-1", "turnstile", true);
    const [url, init] = fn.mock.calls[0]!;
    expect(String(url)).toMatch(/\/tenants\/t-1\/alta\/confirm$/);
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      item: "turnstile",
      done: true,
    });
  });

  it("throws the error code when there is no web yet", async () => {
    stubFetch(422, { error: "alta_confirm_needs_site" });
    await expect(confirmAlta("t-1", "turnstile", true)).rejects.toThrow(
      "alta_confirm_needs_site",
    );
  });
});

describe("fetchTenantCatalog", () => {
  it("GETs the catalog route of the business", async () => {
    const fn = stubFetch(200, { products: [] });
    expect(await fetchTenantCatalog("t-1")).toEqual({ products: [] });
    const [url, init] = fn.mock.calls[0]!;
    expect(String(url)).toMatch(/\/tenants\/t-1\/catalog$/);
    expect(init?.method).toBeUndefined();
  });
});

describe("importCatalog", () => {
  const row = {
    name: "Camisa",
    priceMinor: 350,
    salePriceMinor: null,
    lowStockAlert: null,
    category: "Ropa",
    description: "",
    options: {},
    imageUrls: ["https://x/a.jpg"],
    imageColors: {},
    active: true,
    expectedUpdatedAt: null,
  };

  it("POSTs the rows and the dry-run flag", async () => {
    const result = {
      status: "ok",
      dry_run: true,
      counts: { created: 1, updated: 0, unchanged: 0 },
      rows: [],
    };
    const fn = stubFetch(200, result);
    expect(await importCatalog("t-1", [row], true)).toEqual(result);
    const [url, init] = fn.mock.calls[0]!;
    expect(String(url)).toMatch(/\/tenants\/t-1\/catalog\/import$/);
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      rows: [row],
      dryRun: true,
    });
  });

  it("throws the error code and keeps the row and field the API named", async () => {
    stubFetch(400, { error: "invalid_product", row: 2, field: "price" });
    await expect(importCatalog("t-1", [row], false)).rejects.toMatchObject({
      message: "invalid_product",
      row: 2,
      field: "price",
    });
  });
});

describe("requestR2PhotoUpload", () => {
  it("POSTs the three sizes and the format and returns the three signed uploads", async () => {
    const answer = {
      publicUrl: "https://media.mimbri.com/t/1-a-800.webp",
      uploads: [400, 800, 1600].map((width) => ({
        width,
        uploadUrl: `https://r2/${width}`,
        headers: { "content-type": "image/webp", "cache-control": "x" },
      })),
    };
    const fn = stubFetch(200, answer);
    const sizes = { 400: 1, 800: 2, 1600: 3 };
    expect(await requestR2PhotoUpload("t-1", sizes, "webp")).toEqual(answer);
    const [url, init] = fn.mock.calls[0]!;
    expect(String(url)).toMatch(/\/tenants\/t-1\/catalog\/photo-upload$/);
    expect(JSON.parse(String(init?.body))).toEqual({
      sizes: { "400": 1, "800": 2, "1600": 3 },
      format: "webp",
    });
  });

  it("throws photo_too_large when a version is over its limit", async () => {
    stubFetch(413, { error: "photo_too_large" });
    await expect(
      requestR2PhotoUpload("t-1", { 400: 1, 800: 2, 1600: 3 }, "jpeg"),
    ).rejects.toThrow("photo_too_large");
  });
});

describe("deleteProducts", () => {
  it("POSTs the skus to the delete route and returns the numbers", async () => {
    const answer = { deleted: 2, archived: 1, not_found: 0 };
    const fn = stubFetch(200, answer);
    expect(await deleteProducts("t-1", ["A-1", "A-2", "A-3"])).toEqual(answer);
    const [url, init] = fn.mock.calls[0]!;
    expect(String(url)).toMatch(/\/tenants\/t-1\/catalog\/delete$/);
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      skus: ["A-1", "A-2", "A-3"],
    });
  });

  it("throws the error code the API answered", async () => {
    stubFetch(400, { error: "too_many_skus" });
    await expect(deleteProducts("t-1", ["A-1"])).rejects.toThrow(
      "too_many_skus",
    );
  });
});

describe("fetchDeleteSummary", () => {
  it("GETs the delete-summary route of the business", async () => {
    const summary = {
      name: "Sol",
      slug: "sol",
      status: "paused",
      products: 3,
      photos: 2,
      orders: 1,
      payments: 0,
    };
    const fn = stubFetch(200, summary);
    expect(await fetchDeleteSummary("t-1")).toEqual(summary);
    const [url, init] = fn.mock.calls[0]!;
    expect(String(url)).toMatch(/\/tenants\/t-1\/delete-summary$/);
    expect(init?.method).toBeUndefined();
  });
});

describe("fetchRestaurantCard", () => {
  it("GETs the restaurant card of the business", async () => {
    const card = {
      soldMinor: 3600,
      earnedMinor: -27900,
      reservations: 2,
      currency: "USD",
      lastSeenAt: null,
    };
    const fn = stubFetch(200, card);
    expect(await fetchRestaurantCard("t-1")).toEqual(card);
    const [url, init] = fn.mock.calls[0]!;
    expect(String(url)).toMatch(/\/tenants\/t-1\/restaurant$/);
    expect(init?.method).toBeUndefined();
  });
});

describe("deleteTenant", () => {
  it("DELETEs the business with the typed name and returns the result", async () => {
    const answer = {
      deleted: true,
      photos_removed: 2,
      owner_access: "removed",
      address: "queued",
    };
    const fn = stubFetch(200, answer);
    expect(await deleteTenant("t-1", "Sol")).toEqual(answer);
    const [url, init] = fn.mock.calls[0]!;
    expect(String(url)).toMatch(/\/tenants\/t-1$/);
    expect(init?.method).toBe("DELETE");
    expect(JSON.parse(String(init?.body))).toEqual({ confirm: "Sol" });
  });

  it("throws the error code the API answered", async () => {
    stubFetch(409, { error: "tenant_not_paused" });
    await expect(deleteTenant("t-1", "Sol")).rejects.toThrow(
      "tenant_not_paused",
    );
  });
});
