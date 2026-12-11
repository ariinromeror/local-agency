import { describe, expect, it } from "vitest";
import { presignPut, presignUrl } from "./r2-sign.js";

describe("presignUrl", () => {
  it("reproduce el ejemplo publicado por AWS (URL prefirmada de GET)", async () => {
    // Ejemplo de la documentación de AWS S3 (SigV4 con parámetros en la URL).
    const url = await presignUrl({
      method: "GET",
      host: "examplebucket.s3.amazonaws.com",
      path: "/test.txt",
      region: "us-east-1",
      service: "s3",
      headers: {},
      accessKeyId: "AKIAIOSFODNN7EXAMPLE",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
      now: new Date("2013-05-24T00:00:00Z"),
      expiresSeconds: 86400,
    });
    expect(url).toBe(
      "https://examplebucket.s3.amazonaws.com/test.txt?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request&X-Amz-Date=20130524T000000Z&X-Amz-Expires=86400&X-Amz-SignedHeaders=host&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404",
    );
  });
});

describe("presignPut", () => {
  const base = {
    accountId: "a".repeat(32),
    accessKeyId: "w".repeat(32),
    secretAccessKey: "w".repeat(40),
    bucket: "mimbri-media",
    key: "t1/1700000000000-abc123-800.webp",
    contentType: "image/webp",
    contentLength: 12345,
    cacheControl: "public, max-age=31536000, immutable",
    now: new Date("2026-11-20T00:00:00Z"),
    expiresSeconds: 7200,
  };

  it("da exactamente la URL del vector probado contra R2 real (paso 35)", async () => {
    // Vector anotado en BITACORA.md (paso 35); R2 aceptó esta forma de firma.
    expect(await presignPut(base)).toBe(
      "https://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.r2.cloudflarestorage.com/mimbri-media/t1/1700000000000-abc123-800.webp?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Credential=wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww%2F20261120%2Fauto%2Fs3%2Faws4_request&X-Amz-Date=20261120T000000Z&X-Amz-Expires=7200&X-Amz-SignedHeaders=cache-control%3Bcontent-length%3Bcontent-type%3Bhost&X-Amz-Signature=ac17d3689082f7572b12240494659e61fd5cdf12fb6c02be3be13ac687976b32",
    );
  });

  it("trae la vigencia y las cabeceras firmadas en orden", async () => {
    const url = await presignPut(base);
    expect(url).toContain("X-Amz-Expires=7200");
    expect(url).toContain(
      "X-Amz-SignedHeaders=cache-control%3Bcontent-length%3Bcontent-type%3Bhost",
    );
  });

  it("cambiar 1 byte en contentLength cambia la firma", async () => {
    const a = await presignPut(base);
    const b = await presignPut({ ...base, contentLength: 12346 });
    expect(a).not.toBe(b);
  });
});
