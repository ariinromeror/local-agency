import { describe, expect, it } from "vitest";
import {
  applyOverlay,
  fetchLiveCatalog,
  parseLiveCatalog,
  type LiveCatalogPayload,
} from "./live-catalog.js";

const payload: LiveCatalogPayload = {
  fetchedAt: "2026-11-05T10:00:00.000Z",
  source: "live",
  closedToday: false,
  products: [
    { sku: "A", precio: 5, disponible: true },
    { sku: "B", precio: 7.5, disponible: false },
  ],
};

describe("parseLiveCatalog", () => {
  it("accepts the Worker JSON", () => {
    expect(parseLiveCatalog(payload)).toEqual(payload);
  });
  it("rejects invalid shapes", () => {
    expect(parseLiveCatalog({})).toBeNull();
    expect(parseLiveCatalog(null)).toBeNull();
    expect(
      parseLiveCatalog({
        ...payload,
        products: [{ sku: "A", precio: "x", disponible: true }],
      }),
    ).toBeNull();
    expect(
      parseLiveCatalog({
        ...payload,
        products: [{ sku: "A", precio: -1, disponible: true }],
      }),
    ).toBeNull();
  });
});

describe("applyOverlay", () => {
  const base = [
    { sku: "A", precio: 4 },
    { sku: "B", precio: 7.5 },
    { sku: "C", precio: 9 },
  ];
  it("applies new price and disponible:false, absent SKU unavailable", () => {
    expect(applyOverlay(base, payload)).toEqual([
      { sku: "A", precio: 5, disponible: true },
      { sku: "B", precio: 7.5, disponible: false },
      { sku: "C", precio: 9, disponible: false },
    ]);
  });
  it("stale source behaves like live", () => {
    expect(
      applyOverlay(base, { ...payload, source: "stale" })[2]?.disponible,
    ).toBe(false);
  });
  it("null live keeps base available", () => {
    expect(applyOverlay(base, null)).toEqual(
      base.map((p) => ({ ...p, disponible: true })),
    );
  });
  it("snapshot source keeps absent SKUs available", () => {
    expect(applyOverlay(base, { ...payload, source: "snapshot" })[2]).toEqual({
      sku: "C",
      precio: 9,
      disponible: true,
    });
  });
});

describe("fetchLiveCatalog", () => {
  const ok = (body: unknown) =>
    (async () =>
      new Response(JSON.stringify(body), {
        status: 200,
      })) as unknown as typeof fetch;
  it("returns payload", async () => {
    expect(
      await fetchLiveCatalog("https://x/catalog", { fetchImpl: ok(payload) }),
    ).toEqual(payload);
  });
  it("null on 500", async () => {
    const f = (async () =>
      new Response("no", { status: 500 })) as unknown as typeof fetch;
    expect(await fetchLiveCatalog("https://x", { fetchImpl: f })).toBeNull();
  });
  it("null on invalid JSON", async () => {
    const f = (async () =>
      new Response("{nope", { status: 200 })) as unknown as typeof fetch;
    expect(await fetchLiveCatalog("https://x", { fetchImpl: f })).toBeNull();
  });
  it("null on network rejection", async () => {
    const f = (async () => {
      throw new TypeError("net");
    }) as unknown as typeof fetch;
    expect(await fetchLiveCatalog("https://x", { fetchImpl: f })).toBeNull();
  });
  it("null when fetch never resolves (timeout)", async () => {
    const f = ((_u: unknown, init?: RequestInit) =>
      new Promise((_res, rej) => {
        init?.signal?.addEventListener("abort", () =>
          rej(new Error("aborted")),
        );
      })) as unknown as typeof fetch;
    expect(
      await fetchLiveCatalog("https://x", { fetchImpl: f, timeoutMs: 20 }),
    ).toBeNull();
  });
});
