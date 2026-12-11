import { afterEach, describe, expect, it, vi } from "vitest";
import { readCatalogLight } from "./alta-catalog.js";
import { fakeEnv } from "./fake-supabase.js";

const TENANT = "11111111-1111-4111-8111-111111111111";

function stubFetch(answer: () => Response) {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL | Request) => {
      calls.push(String(url));
      return answer();
    }),
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("readCatalogLight", () => {
  it("a panel business with an active product that has a photo is ok", async () => {
    const calls = stubFetch(() => new Response(JSON.stringify([{ id: "p1" }])));
    const light = await readCatalogLight(fakeEnv, {
      id: TENANT,
    });
    expect(light).toEqual({ status: "ok" });
    expect(calls[0]).toContain("/rest/v1/catalog_items?");
    expect(calls[0]).toContain(`tenant_id=eq.${TENANT}`);
    expect(calls[0]).toContain("active=eq.true");
    expect(calls[0]).toContain("image_url=not.is.null");
    expect(calls[0]).toContain("limit=1");
  });

  it("no matching row (no products, none with a photo, or only hidden ones) is missing", async () => {
    stubFetch(() => new Response("[]"));
    const light = await readCatalogLight(fakeEnv, {
      id: TENANT,
    });
    expect(light).toEqual({ status: "missing", reason: "no_products" });
  });

  it("an empty photo string does not count as a photo", async () => {
    const calls = stubFetch(() => new Response("[]"));
    await readCatalogLight(fakeEnv, { id: TENANT });
    expect(calls[0]).toContain("image_url=neq.");
  });

  it("a database failure is a warning, not ok and not a thrown error", async () => {
    stubFetch(() => new Response("boom", { status: 500 }));
    await expect(readCatalogLight(fakeEnv, { id: TENANT })).resolves.toEqual({
      status: "warn",
      reason: "unavailable",
    });
  });

  it("a network error is a warning too", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("network");
      }),
    );
    await expect(readCatalogLight(fakeEnv, { id: TENANT })).resolves.toEqual({
      status: "warn",
      reason: "unavailable",
    });
  });
});
