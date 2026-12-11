import { afterEach, describe, expect, it, vi } from "vitest";
import type { createAuth, OwnerContext } from "./auth.js";
import type { OwnerApiEnv } from "./env.js";
import { fakeFetch, jsonResponse } from "./fake-fetch.js";
import { createHandler } from "./index.js";
import { createR2PhotoUpload, ownPath, removePhotos } from "./photos.js";

const ORIGIN = "https://panel.example";
const env: OwnerApiEnv = {
  SUPABASE_URL: "https://proj.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "k".repeat(32),
  OWNER_PANEL_ORIGINS: ORIGIN,
  MEDIA_PUBLIC_BASE: "https://media.mimbri.com",
  R2_ACCOUNT_ID: "a".repeat(32),
  R2_ACCESS_KEY_ID: "w".repeat(32),
  R2_SECRET_ACCESS_KEY: "w".repeat(40),
};
const T = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const CTX: OwnerContext = {
  userId: "u1",
  email: "a@b.co",
  tenantId: T,
  tenantName: "Sol",
  tenantSlug: "sol",
  currency: "USD",
  timezone: "America/Guayaquil",
  readOnly: false,
};
type Auth = ReturnType<typeof createAuth>;
const auth = (ctx: OwnerContext): Auth => ({ resolve: async () => ctx });

/** What Supabase answers: room for photos left (by default plenty) and, to sign an upload, a relative URL with the token. */
function signAnswer(call: { url: string }): Response {
  if (call.url.includes("/rpc/catalog_photo_quota_left")) {
    return jsonResponse(250);
  }
  if (call.url.includes("/rpc/claim_photo_upload")) return jsonResponse(true);
  const path = new URL(call.url).pathname.replace("/storage/v1", "");
  return jsonResponse({ url: `${path}?token=tok123` });
}

function req(method: string, path: string, body?: unknown): Request {
  return new Request(`https://owner.example${path}`, {
    method,
    headers: { origin: ORIGIN },
    ...(body === undefined
      ? {}
      : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
}

afterEach(() => vi.restoreAllMocks());

describe("removePhotos", () => {
  const folder = `https://proj.supabase.co/storage/v1/object/public/catalog-photos/${T}/`;

  it("ignores URLs outside this business folder (no call to Storage)", async () => {
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse([]));
    await removePhotos(
      env,
      CTX,
      [
        "https://proj.supabase.co/storage/v1/object/public/catalog-photos/22222222-2222-4222-8222-222222222222/a.jpg",
        `${folder}../x.jpg`,
        "https://evil.example/a.jpg",
      ],
      fetchImpl,
    );
    expect(calls).toHaveLength(0);
  });

  it("sends the paths of the business's own photos in ONE call and never throws", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse({}, 502));
    await removePhotos(
      env,
      CTX,
      [`${folder}a.jpg`, `${folder}b.jpg`],
      fetchImpl,
    );
    expect(calls).toHaveLength(1);
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
      prefixes: [`${T}/a.jpg`, `${T}/b.jpg`],
    });
    expect(log).toHaveBeenCalledWith("[owner-api]", "photo_delete_status_502");
  });
});

describe("POST /catalog/photo-url with the old contract", () => {
  it("410 upload_contract_outdated for { size } and calls nothing", async () => {
    const { fetchImpl, calls } = fakeFetch(signAnswer);
    const res = await createHandler({ auth: auth(CTX), fetchImpl })(
      req("POST", "/catalog/photo-url", { size: 200 * 1024 }),
      env,
    );
    expect(res.status).toBe(410);
    expect(await res.json()).toEqual({ error: "upload_contract_outdated" });
    expect(calls).toHaveLength(0);
  });

  it.each([
    ["no body", undefined],
    ["not JSON", "no es json"],
    ["an empty object", {}],
  ])(
    "410 upload_contract_outdated when %s (never a Supabase upload)",
    async (_n, body) => {
      const { fetchImpl, calls } = fakeFetch(signAnswer);
      const res = await createHandler({ auth: auth(CTX), fetchImpl })(
        req("POST", "/catalog/photo-url", body),
        env,
      );
      expect(res.status).toBe(410);
      expect(calls).toHaveLength(0);
    },
  );

  it("403 tenant_read_only without calling Supabase", async () => {
    const { fetchImpl, calls } = fakeFetch(signAnswer);
    const res = await createHandler({
      auth: auth({ ...CTX, readOnly: true }),
      fetchImpl,
    })(req("POST", "/catalog/photo-url", { size: 1000 }), env);
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ error: "tenant_read_only" });
    expect(calls).toHaveLength(0);
  });
});

/** `env` sin una de sus claves (un secreto que falta). */
function without(name: string): OwnerApiEnv {
  const copy: Record<string, unknown> = { ...env };
  delete copy[name];
  return copy as unknown as OwnerApiEnv;
}

const R2_BODY = {
  sizes: { "400": 30_000, "800": 100_000, "1600": 300_000 },
  format: "webp",
};

describe("createR2PhotoUpload", () => {
  const NOW = new Date("2026-11-20T00:00:00Z");
  const sizes = { 400: 30_000, 800: 100_000, 1600: 300_000 } as const;

  it("returns three signed R2 uploads for the owner's business and the 800 public URL", async () => {
    const { fetchImpl, calls } = fakeFetch(signAnswer);
    const out = await createR2PhotoUpload(
      env,
      CTX,
      { sizes, format: "webp" },
      fetchImpl,
      NOW,
    );
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toContain("/rpc/catalog_photo_quota_left");
    expect(calls[1]!.url).toContain("/rpc/claim_photo_upload");
    expect(out.publicUrl).toMatch(
      new RegExp(
        `^https://media\\.mimbri\\.com/${T}/[0-9]+-[a-z0-9]+-800\\.webp$`,
      ),
    );
    expect(out.uploads).toHaveLength(3);
    for (const u of out.uploads) {
      expect(new URL(u.uploadUrl).pathname).toMatch(
        new RegExp(`^/mimbri-media/${T}/[0-9]+-[a-z0-9]+-${u.width}\\.webp$`),
      );
      expect(u.headers).toEqual({
        "content-type": "image/webp",
        "cache-control": "public, max-age=31536000, immutable",
      });
    }
  });

  it("ends in .jpg for format jpeg", async () => {
    const { fetchImpl } = fakeFetch(signAnswer);
    const out = await createR2PhotoUpload(
      env,
      CTX,
      { sizes, format: "jpeg" },
      fetchImpl,
      NOW,
    );
    expect(out.publicUrl.endsWith("-800.jpg")).toBe(true);
    expect(out.uploads[1]!.headers["content-type"]).toBe("image/jpeg");
  });

  it.each([
    ["400", { 400: 60 * 1024 + 1, 800: 1, 1600: 1 }],
    ["800", { 400: 1, 800: 180 * 1024 + 1, 1600: 1 }],
    ["1600", { 400: 1, 800: 1, 1600: 450 * 1024 + 1 }],
  ])(
    "413 photo_too_large when the %s version is over its limit, calling nothing",
    async (_w, big) => {
      const { fetchImpl, calls } = fakeFetch(signAnswer);
      await expect(
        createR2PhotoUpload(
          env,
          CTX,
          { sizes: big, format: "webp" },
          fetchImpl,
          NOW,
        ),
      ).rejects.toMatchObject({ status: 413, code: "photo_too_large" });
      expect(calls).toHaveLength(0);
    },
  );

  it("409 photo_quota_reached when there is no room left", async () => {
    const { fetchImpl } = fakeFetch(() => jsonResponse(0));
    await expect(
      createR2PhotoUpload(env, CTX, { sizes, format: "webp" }, fetchImpl, NOW),
    ).rejects.toMatchObject({ status: 409, code: "photo_quota_reached" });
  });

  it("429 photo_upload_limit_reached when today's limit is used up", async () => {
    const { fetchImpl } = fakeFetch((call) =>
      call.url.includes("/rpc/claim_photo_upload")
        ? jsonResponse(false)
        : signAnswer(call),
    );
    await expect(
      createR2PhotoUpload(env, CTX, { sizes, format: "webp" }, fetchImpl, NOW),
    ).rejects.toMatchObject({
      status: 429,
      code: "photo_upload_limit_reached",
    });
  });

  it("403 tenant_read_only", async () => {
    const { fetchImpl, calls } = fakeFetch(signAnswer);
    await expect(
      createR2PhotoUpload(
        env,
        { ...CTX, readOnly: true },
        { sizes, format: "webp" },
        fetchImpl,
        NOW,
      ),
    ).rejects.toMatchObject({ status: 403, code: "tenant_read_only" });
    expect(calls).toHaveLength(0);
  });

  it.each([
    ["MEDIA_PUBLIC_BASE"],
    ["R2_ACCOUNT_ID"],
    ["R2_ACCESS_KEY_ID"],
    ["R2_SECRET_ACCESS_KEY"],
  ])(
    "503 service_unavailable without leaking when %s is missing",
    async (name) => {
      const log = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
      const { fetchImpl } = fakeFetch(signAnswer);
      const err = await createR2PhotoUpload(
        without(name),
        CTX,
        { sizes, format: "webp" },
        fetchImpl,
        NOW,
      ).catch(
        (e: unknown) => e as { status: number; code: string; message: string },
      );
      expect(err).toMatchObject({ status: 503, code: "service_unavailable" });
      expect(JSON.stringify(err)).not.toContain(name);
      expect(JSON.stringify(log.mock.calls)).not.toContain("w".repeat(32));
    },
  );
});

describe("POST /catalog/photo-url with the R2 contract", () => {
  const call = (body: unknown, fetchImpl: typeof fetch) =>
    createHandler({ auth: auth(CTX), fetchImpl })(
      req("POST", "/catalog/photo-url", body),
      env,
    );

  it("answers publicUrl and three uploads; the business comes from the owner, not the body", async () => {
    const { fetchImpl } = fakeFetch(signAnswer);
    const res = await call(
      { ...R2_BODY, tenantId: "evil", tenant_id: "evil" },
      fetchImpl,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      publicUrl: string;
      uploads: { width: number; uploadUrl: string }[];
    };
    expect(body.publicUrl).toContain(`/${T}/`);
    expect(body.uploads.map((u) => u.width)).toEqual([400, 800, 1600]);
    expect(JSON.stringify(body)).not.toContain("w".repeat(40));
    expect(JSON.stringify(body)).not.toContain("evil");
  });

  it("400 invalid_body for a broken R2 body (sizes present, wrong)", async () => {
    const { fetchImpl, calls } = fakeFetch(signAnswer);
    const res = await call({ sizes: { "400": 1 }, format: "webp" }, fetchImpl);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "invalid_body" });
    expect(calls).toHaveLength(0);
  });

  it("413 photo_too_large over the 800 limit", async () => {
    const { fetchImpl } = fakeFetch(signAnswer);
    const res = await call(
      { sizes: { "400": 1, "800": 181 * 1024, "1600": 1 }, format: "webp" },
      fetchImpl,
    );
    expect(res.status).toBe(413);
    expect(await res.json()).toMatchObject({ error: "photo_too_large" });
  });
});

describe("ownPath", () => {
  const media = `https://media.mimbri.com/${T}/1700000000000-abc123-800.webp`;
  const supa = `https://proj.supabase.co/storage/v1/object/public/catalog-photos/${T}/a.jpg`;

  it("tells R2 photos from Supabase ones and gives the key", () => {
    expect(ownPath(env, CTX, media)).toEqual({
      store: "r2",
      key: `${T}/1700000000000-abc123-800.webp`,
    });
    expect(ownPath(env, CTX, supa)).toEqual({
      store: "supabase",
      key: `${T}/a.jpg`,
    });
  });

  it.each([
    ["other business", `https://media.mimbri.com/${OTHER}/1-a-800.webp`],
    ["dot-dot", `https://media.mimbri.com/${T}/../${OTHER}/1-a-800.webp`],
    ["query", `${media}?a=1`],
    ["hash", `${media}#a`],
    ["other host", `https://evil.example/${T}/1-a-800.webp`],
    ["other width", `https://media.mimbri.com/${T}/1-a-400.webp`],
    ["bad extension", `${media}.exe`],
  ])("null for %s", (_n, url) => {
    expect(ownPath(env, CTX, url)).toBeNull();
  });

  it("null for R2 URLs when MEDIA_PUBLIC_BASE is not set", () => {
    expect(ownPath(without("MEDIA_PUBLIC_BASE"), CTX, media)).toBeNull();
  });
});

describe("removePhotos with R2 photos", () => {
  const r2 = (name: string, tenant = T) =>
    `https://media.mimbri.com/${tenant}/${name}`;
  const withMedia = (del: (keys: string | string[]) => Promise<void>) =>
    ({ ...env, MEDIA: { delete: del } }) as unknown as typeof env;

  it("deletes the three versions of each R2 photo and does not touch Supabase", async () => {
    const del = vi.fn(async () => undefined);
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse([]));
    await removePhotos(
      withMedia(del),
      CTX,
      [r2("1-a-800.webp"), r2("2-b-800.jpg")],
      fetchImpl,
    );
    expect(calls).toHaveLength(0);
    expect(del).toHaveBeenCalledTimes(1);
    expect(del).toHaveBeenCalledWith([
      `${T}/1-a-400.webp`,
      `${T}/1-a-800.webp`,
      `${T}/1-a-1600.webp`,
      `${T}/2-b-400.jpg`,
      `${T}/2-b-800.jpg`,
      `${T}/2-b-1600.jpg`,
    ]);
  });

  it("ignores R2 photos of another business", async () => {
    const del = vi.fn(async () => undefined);
    const { fetchImpl } = fakeFetch(() => jsonResponse([]));
    await removePhotos(
      withMedia(del),
      CTX,
      [
        r2("1-a-800.webp", "22222222-2222-4222-8222-222222222222"),
        r2("../x-800.webp"),
      ],
      fetchImpl,
    );
    expect(del).not.toHaveBeenCalled();
  });

  it("does not throw when R2 fails, and still cleans the Supabase ones", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const del = vi.fn(async () => {
      throw new Error("boom");
    });
    const { fetchImpl, calls } = fakeFetch(() => jsonResponse({}));
    const folder = `https://proj.supabase.co/storage/v1/object/public/catalog-photos/${T}/`;
    await removePhotos(
      withMedia(del),
      CTX,
      [r2("1-a-800.webp"), `${folder}a.jpg`],
      fetchImpl,
    );
    expect(log).toHaveBeenCalledWith("[owner-api]", "photo_delete_r2_failed");
    expect(calls).toHaveLength(1);
  });

  it("without the MEDIA binding it only logs", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { fetchImpl } = fakeFetch(() => jsonResponse([]));
    await removePhotos(env, CTX, [r2("1-a-800.webp")], fetchImpl);
    expect(log).toHaveBeenCalledWith("[owner-api]", "photo_delete_r2_failed");
  });
});
