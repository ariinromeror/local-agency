import { describe, expect, it } from "vitest";
import { uploadPhotoVariants, type UploadAnswer } from "./photo-upload.js";
import type { PhotoVariants } from "./photo.js";

const variants: PhotoVariants = {
  format: "webp",
  ext: "webp",
  blobs: {
    400: new Blob([new Uint8Array(10)], { type: "image/webp" }),
    800: new Blob([new Uint8Array(20)], { type: "image/webp" }),
    1600: new Blob([new Uint8Array(30)], { type: "image/webp" }),
  },
};
const headers = {
  "content-type": "image/webp",
  "cache-control": "public, max-age=31536000, immutable",
};
const answer: UploadAnswer = {
  publicUrl: "https://media.mimbri.com/t1/1-abc-800.webp",
  uploads: [400, 800, 1600].map((width) => ({
    width: width as 400 | 800 | 1600,
    uploadUrl: `https://r2.example/${width}`,
    headers,
  })),
};
const shrink = async () => variants;
const noWait = [0, 0] as const;

describe("uploadPhotoVariants", () => {
  it("pide la subida con los tamaños y manda 3 PUT con las cabeceras exactas", async () => {
    const puts: { url: string; init: RequestInit }[] = [];
    const bodies: unknown[] = [];
    const url = await uploadPhotoVariants(
      new Blob([]),
      async (body) => {
        bodies.push(body);
        return answer;
      },
      async (u, init) => {
        puts.push({ url: String(u), init: init as RequestInit });
        return new Response(null, { status: 200 });
      },
      { shrink, waits: noWait },
    );
    expect(url).toBe("https://media.mimbri.com/t1/1-abc-800.webp");
    expect(bodies).toEqual([
      { sizes: { 400: 10, 800: 20, 1600: 30 }, format: "webp" },
    ]);
    expect(puts.map((p) => p.url).sort()).toEqual([
      "https://r2.example/1600",
      "https://r2.example/400",
      "https://r2.example/800",
    ]);
    for (const p of puts) {
      expect(p.init.method).toBe("PUT");
      expect(p.init.headers).toEqual(headers);
    }
    const p800 = puts.find((p) => p.url.endsWith("/800"));
    expect(p800?.init.body).toBe(variants.blobs[800]);
  });

  it("si un PUT falla tras los reintentos no devuelve ninguna URL", async () => {
    let calls = 0;
    await expect(
      uploadPhotoVariants(
        new Blob([]),
        async () => answer,
        async (u) => {
          if (String(u).endsWith("/800")) {
            calls++;
            throw new TypeError("network");
          }
          return new Response(null, { status: 200 });
        },
        { shrink, waits: noWait },
      ),
    ).rejects.toThrow("upload_failed");
    expect(calls).toBe(3);
  });

  it("reintenta un fallo de red y termina bien", async () => {
    let calls = 0;
    const url = await uploadPhotoVariants(
      new Blob([]),
      async () => answer,
      async () => {
        calls++;
        if (calls === 1) throw new TypeError("network");
        return new Response(null, { status: 200 });
      },
      { shrink, waits: noWait },
    );
    expect(url).toBe(answer.publicUrl);
    expect(calls).toBe(4);
  });

  it("un 4xx no se reintenta", async () => {
    let calls = 0;
    await expect(
      uploadPhotoVariants(
        new Blob([]),
        async () => answer,
        async (u) => {
          if (String(u).endsWith("/400")) {
            calls++;
            return new Response(null, { status: 403 });
          }
          return new Response(null, { status: 200 });
        },
        { shrink, waits: noWait },
      ),
    ).rejects.toThrow("upload_failed");
    expect(calls).toBe(1);
  });
});
