import { describe, expect, it } from "vitest";
import {
  createR2Upload,
  parseR2UploadRequest,
  photoTooLarge,
  PHOTO_MAX_BYTES,
} from "./r2-upload.js";

const ARGS = {
  accountId: "a".repeat(32),
  accessKeyId: "w".repeat(32),
  secretAccessKey: "w".repeat(40),
  publicBase: "https://media.mimbri.com/",
  tenantId: "t1",
  sizes: { 400: 1000, 800: 2000, 1600: 3000 },
  now: new Date("2026-11-20T00:00:00Z"),
  stem: "1700000000000-abc123",
} as const;

describe("parseR2UploadRequest", () => {
  it("accepts three whole positive sizes and a format", () => {
    expect(
      parseR2UploadRequest({
        sizes: { "400": 1, "800": 2, "1600": 3 },
        format: "webp",
      }),
    ).toEqual({ sizes: { 400: 1, 800: 2, 1600: 3 }, format: "webp" });
    expect(
      parseR2UploadRequest({
        sizes: { "400": 1, "800": 2, "1600": 3 },
        format: "jpeg",
      })?.format,
    ).toBe("jpeg");
  });

  it.each([
    ["no object", "x"],
    ["no sizes", { format: "webp" }],
    ["missing width", { sizes: { "400": 1, "800": 2 }, format: "webp" }],
    ["zero size", { sizes: { "400": 0, "800": 2, "1600": 3 }, format: "webp" }],
    [
      "fraction",
      { sizes: { "400": 1.5, "800": 2, "1600": 3 }, format: "webp" },
    ],
    [
      "text size",
      { sizes: { "400": "1", "800": 2, "1600": 3 }, format: "webp" },
    ],
    ["bad format", { sizes: { "400": 1, "800": 2, "1600": 3 }, format: "png" }],
  ])("rejects %s", (_name, body) => {
    expect(parseR2UploadRequest(body)).toBeNull();
  });
});

describe("photoTooLarge", () => {
  it("is false at the limits and true one byte over, per version", () => {
    const ok = { ...PHOTO_MAX_BYTES };
    expect(photoTooLarge(ok)).toBe(false);
    expect(photoTooLarge({ ...ok, 400: ok[400] + 1 })).toBe(true);
    expect(photoTooLarge({ ...ok, 800: ok[800] + 1 })).toBe(true);
    expect(photoTooLarge({ ...ok, 1600: ok[1600] + 1 })).toBe(true);
  });
  it("uses 60, 180 and 450 KB", () => {
    expect(PHOTO_MAX_BYTES).toEqual({
      400: 60 * 1024,
      800: 180 * 1024,
      1600: 450 * 1024,
    });
  });
});

describe("createR2Upload", () => {
  it("gives the 800 version as public URL and three signed uploads with exact headers", async () => {
    const out = await createR2Upload({ ...ARGS, format: "webp" });
    expect(out.publicUrl).toBe(
      "https://media.mimbri.com/t1/1700000000000-abc123-800.webp",
    );
    expect(out.uploads.map((u) => u.width)).toEqual([400, 800, 1600]);
    for (const u of out.uploads) {
      expect(u.headers).toEqual({
        "content-type": "image/webp",
        "cache-control": "public, max-age=31536000, immutable",
      });
      const url = new URL(u.uploadUrl);
      expect(url.host).toBe(`${"a".repeat(32)}.r2.cloudflarestorage.com`);
      expect(url.pathname).toBe(
        `/mimbri-media/t1/1700000000000-abc123-${u.width}.webp`,
      );
      expect(url.searchParams.get("X-Amz-Expires")).toBe("900");
      expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe(
        "cache-control;content-length;content-type;host",
      );
    }
  });

  it("signs the size of each version (changing one byte changes the signature)", async () => {
    const a = await createR2Upload({ ...ARGS, format: "webp" });
    const b = await createR2Upload({
      ...ARGS,
      sizes: { 400: 1001, 800: 2000, 1600: 3000 },
      format: "webp",
    });
    const sig = (o: typeof a, w: number) =>
      new URL(o.uploads.find((u) => u.width === w)!.uploadUrl).searchParams.get(
        "X-Amz-Signature",
      );
    expect(sig(a, 400)).not.toBe(sig(b, 400));
    expect(sig(a, 800)).toBe(sig(b, 800));
  });

  it("uses .jpg and image/jpeg for the jpeg format", async () => {
    const out = await createR2Upload({ ...ARGS, format: "jpeg" });
    expect(out.publicUrl.endsWith("-800.jpg")).toBe(true);
    expect(out.uploads[0]?.headers["content-type"]).toBe("image/jpeg");
    expect(
      new URL(out.uploads[2]!.uploadUrl).pathname.endsWith("-1600.jpg"),
    ).toBe(true);
  });

  it("never puts a secret in the answer", async () => {
    const text = JSON.stringify(
      await createR2Upload({ ...ARGS, format: "webp" }),
    );
    expect(text).not.toContain("w".repeat(40));
  });
});
