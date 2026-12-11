import { mkdtempSync, readFileSync, statSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { instructions, makeVapidKeys, saveVapidKeys } from "./vapid.mjs";

const unb64url = (s) => Buffer.from(s, "base64url");

describe("makeVapidKeys", () => {
  it("da una pública de 65 bytes (0x04 + x + y) y una privada JWK en base64", async () => {
    const { privateKeyB64, publicKey } = await makeVapidKeys();
    const pub = unb64url(publicKey);
    expect(pub.length).toBe(65);
    expect(pub[0]).toBe(4);
    const jwk = JSON.parse(Buffer.from(privateKeyB64, "base64").toString());
    expect(jwk).toMatchObject({ kty: "EC", crv: "P-256", alg: "ES256" });
    expect(typeof jwk.d).toBe("string");
    // La pública sale de las mismas x e y del JWK: es lo que deriva el order-worker.
    expect(pub.subarray(1, 33).equals(unb64url(jwk.x))).toBe(true);
    expect(pub.subarray(33).equals(unb64url(jwk.y))).toBe(true);
  });

  it("cada llamada da un par distinto", async () => {
    const a = await makeVapidKeys();
    const b = await makeVapidKeys();
    expect(a.publicKey).not.toBe(b.publicKey);
    expect(a.privateKeyB64).not.toBe(b.privateKeyB64);
  });
});

describe("saveVapidKeys", () => {
  it("guarda la privada y la pública en archivos privados (700 y 600)", async () => {
    const dir = join(mkdtempSync(join(tmpdir(), "vapid-")), "claves");
    const keys = await makeVapidKeys();
    const paths = saveVapidKeys(dir, keys);
    expect(readFileSync(paths.privateFile, "utf8")).toBe(keys.privateKeyB64);
    expect(readFileSync(paths.publicFile, "utf8")).toBe(keys.publicKey);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(statSync(paths.privateFile).mode & 0o777).toBe(0o600);
    expect(statSync(paths.publicFile).mode & 0o777).toBe(0o600);
  });

  it("se niega a pisar unas llaves que ya existen (cambiarlas deja sin aviso a todos)", async () => {
    const dir = join(mkdtempSync(join(tmpdir(), "vapid-")), "claves");
    const first = await makeVapidKeys();
    const paths = saveVapidKeys(dir, first);
    expect(() =>
      saveVapidKeys(dir, { privateKeyB64: "x", publicKey: "y" }),
    ).toThrow(/ya existen/);
    expect(readFileSync(paths.privateFile, "utf8")).toBe(first.privateKeyB64);
    expect(existsSync(paths.publicFile)).toBe(true);
  });
});

describe("instructions", () => {
  it("imprime la pública y los comandos, y nunca la privada", async () => {
    const keys = await makeVapidKeys();
    const dir = "/home/x/.vapid-b6";
    const text = instructions(dir, keys.publicKey);
    expect(text).toContain(keys.publicKey);
    expect(text).toContain(
      "wrangler secret put VAPID_PRIVATE_KEY < /home/x/.vapid-b6/private.b64",
    );
    expect(text).toContain(
      "wrangler secret put VAPID_PUBLIC_KEY < /home/x/.vapid-b6/public.txt",
    );
    expect(text).toContain("shred -u /home/x/.vapid-b6/private.b64");
    expect(text).not.toContain(keys.privateKeyB64);
  });
});
