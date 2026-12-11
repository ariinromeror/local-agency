import { describe, expect, it } from "vitest";
import {
  bestFormat,
  coverCrop,
  PhotoError,
  shrinkVariants,
  shrinkWith,
  targetSize,
  type PhotoDeps,
  type Size,
} from "./photo.js";

describe("targetSize", () => {
  it("lleva el lado largo a 1200 sin deformar", () => {
    expect(targetSize(4000, 3000)).toEqual({ width: 1200, height: 900 });
    expect(targetSize(3000, 4000)).toEqual({ width: 900, height: 1200 });
  });

  it("no agranda una foto que ya es chica", () => {
    expect(targetSize(800, 600)).toEqual({ width: 800, height: 600 });
  });
});

function fakeDeps(
  sizes: Record<string, number>,
  calls: number[] = [],
): PhotoDeps {
  return {
    read: async () => ({ width: 4000, height: 3000 }),
    encode: async (_size, quality) => {
      calls.push(quality);
      return new Blob([new Uint8Array(sizes[String(quality)] ?? 0)]);
    },
  };
}

describe("shrinkWith", () => {
  it("usa calidad 0.8 y la deja si pesa menos de 300 KB", async () => {
    const calls: number[] = [];
    const blob = await shrinkWith(fakeDeps({ "0.8": 100_000 }, calls));
    expect(blob.size).toBe(100_000);
    expect(calls).toEqual([0.8]);
  });

  it("baja a 0.6 si con 0.8 pesa más de 300 KB", async () => {
    const calls: number[] = [];
    const blob = await shrinkWith(
      fakeDeps({ "0.8": 400_000, "0.6": 250_000 }, calls),
    );
    expect(blob.size).toBe(250_000);
    expect(calls).toEqual([0.8, 0.6]);
  });

  it("lanza photo_too_large si aun con 0.6 pesa más de 300 KB", async () => {
    await expect(
      shrinkWith(fakeDeps({ "0.8": 500_000, "0.6": 350_000 })),
    ).rejects.toMatchObject({ reason: "too_large" });
  });

  it("lanza unreadable si el archivo no se puede leer", async () => {
    const deps: PhotoDeps = {
      read: async () => {
        throw new Error("x");
      },
      encode: async () => new Blob([]),
    };
    const err = await shrinkWith(deps).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PhotoError);
    expect(err).toMatchObject({ reason: "unreadable" });
  });
});

describe("coverCrop", () => {
  it("recorta 16:9 centrado y reduce a 1600x900", () => {
    expect(coverCrop(4000, 3000)).toEqual({
      sx: 0,
      sy: 375,
      sw: 4000,
      sh: 2250,
      outW: 1600,
      outH: 900,
    });
  });
  it("en foto alta y chica recorta centrado vertical sin agrandar", () => {
    expect(coverCrop(1000, 2000)).toEqual({
      sx: 0,
      sy: 718.75,
      sw: 1000,
      sh: 562.5,
      outW: 1000,
      outH: 563,
    });
  });
  it("en foto muy ancha recorta los lados", () => {
    const c = coverCrop(3200, 900);
    expect(c.sh).toBe(900);
    expect(c.sw).toBe(1600);
    expect(c.sx).toBe(800);
  });
});

describe("bestFormat", () => {
  it("elige WebP si el codificador devuelve image/webp", async () => {
    const deps: PhotoDeps = {
      read: async () => ({ width: 10, height: 10 }),
      encode: async () => new Blob([new Uint8Array(4)], { type: "image/webp" }),
    };
    expect(await bestFormat(deps)).toBe("webp");
  });

  it("cae a JPEG si el codificador devuelve PNG (Safari)", async () => {
    const deps: PhotoDeps = {
      read: async () => ({ width: 10, height: 10 }),
      encode: async () => new Blob([new Uint8Array(4)], { type: "image/png" }),
    };
    expect(await bestFormat(deps)).toBe("jpeg");
  });

  it("cae a JPEG si el codificador falla", async () => {
    const deps: PhotoDeps = {
      read: async () => ({ width: 10, height: 10 }),
      encode: async () => {
        throw new Error("x");
      },
    };
    expect(await bestFormat(deps)).toBe("jpeg");
  });
});

function variantDeps(
  source: Size,
  opts: { webp?: boolean; bytes?: (w: number, q: number) => number } = {},
  seen: { width: number; quality: number; mime?: string | undefined }[] = [],
): PhotoDeps {
  const webp = opts.webp ?? true;
  return {
    read: async () => source,
    encode: async (size, quality, mime) => {
      const long = Math.max(size.width, size.height);
      seen.push({ width: long, quality, mime });
      const type = mime === "image/webp" && !webp ? "image/png" : mime;
      return new Blob([new Uint8Array(opts.bytes?.(long, quality) ?? 1000)], {
        type: type ?? "image/jpeg",
      });
    },
  };
}

describe("shrinkVariants", () => {
  it("saca tres versiones de 400, 800 y 1600 px en WebP", async () => {
    const v = await shrinkVariants(
      new Blob([]),
      variantDeps({ width: 4000, height: 3000 }),
    );
    expect(v.format).toBe("webp");
    expect(v.ext).toBe("webp");
    expect(Object.keys(v.blobs).sort()).toEqual(["1600", "400", "800"]);
  });

  it("nunca agranda: una foto de 600 px da 400, 600 y 600", async () => {
    const seen: { width: number; quality: number }[] = [];
    await shrinkVariants(
      new Blob([]),
      variantDeps({ width: 600, height: 450 }, {}, seen),
    );
    const finals = seen.filter((s) => s.width > 1).map((s) => s.width);
    expect(finals).toEqual([400, 600, 600]);
  });

  it("sin WebP (Safari) las tres salen en JPEG con extensión jpg", async () => {
    const v = await shrinkVariants(
      new Blob([]),
      variantDeps({ width: 4000, height: 3000 }, { webp: false }),
    );
    expect(v.format).toBe("jpeg");
    expect(v.ext).toBe("jpg");
    for (const w of [400, 800, 1600] as const) {
      expect(v.blobs[w].type).toBe("image/jpeg");
    }
  });

  it("baja la calidad si una versión pasa su tope y la deja si cabe", async () => {
    const v = await shrinkVariants(
      new Blob([]),
      variantDeps(
        { width: 4000, height: 3000 },
        { bytes: (w, q) => (w === 800 && q === 0.8 ? 200 * 1024 : 1000) },
      ),
    );
    expect(v.blobs[800].size).toBe(1000);
  });

  it("lanza too_large si una versión no cabe en su tope", async () => {
    await expect(
      shrinkVariants(
        new Blob([]),
        variantDeps(
          { width: 4000, height: 3000 },
          { bytes: (w) => (w === 400 ? 70 * 1024 : 1000) },
        ),
      ),
    ).rejects.toMatchObject({ reason: "too_large" });
  });

  it("lanza unreadable si no se puede leer (HEIC)", async () => {
    const deps: PhotoDeps = {
      read: async () => {
        throw new Error("heic");
      },
      encode: async () => new Blob([]),
    };
    await expect(shrinkVariants(new Blob([]), deps)).rejects.toMatchObject({
      reason: "unreadable",
    });
  });
});
