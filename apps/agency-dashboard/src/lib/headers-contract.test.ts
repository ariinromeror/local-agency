import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const SUPABASE = "https://abcdefghijklmnopqrst.supabase.co";
const MEDIA = "https://media.mimbri.com";
const R2_UPLOAD = /^https:\/\/[0-9a-f]{32}\.r2\.cloudflarestorage\.com$/;

function directives(): Map<string, string[]> {
  const text = readFileSync(
    `${ROOT}apps/agency-dashboard/public/_headers`,
    "utf8",
  );
  const line = text
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.startsWith("Content-Security-Policy:"));
  if (!line) throw new Error("Falta Content-Security-Policy en _headers");
  const map = new Map<string, string[]>();
  for (const part of line.slice("Content-Security-Policy:".length).split(";")) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) map.set(name, values);
  }
  return map;
}

describe("cabeceras de seguridad del CRM", () => {
  it("deja ver las fotos del catálogo", () => {
    const img = directives().get("img-src") ?? [];
    expect(img).toEqual(expect.arrayContaining(["'self'", "data:", SUPABASE]));
  });

  it("deja ver las fotos de media.mimbri.com", () => {
    expect(directives().get("img-src") ?? []).toContain(MEDIA);
  });

  it("deja subir las fotos al punto de subida de R2 de la cuenta", () => {
    const connect = directives().get("connect-src") ?? [];
    expect(connect.filter((v) => R2_UPLOAD.test(v))).toHaveLength(1);
  });

  it("deja subir fotos a Supabase", () => {
    const connect = directives().get("connect-src") ?? [];
    expect(connect).toEqual(expect.arrayContaining(["'self'", SUPABASE]));
  });

  it("no abre la puerta a cualquier sitio", () => {
    for (const [, values] of directives()) {
      expect(values).not.toContain("*");
      expect(values).not.toContain("https:");
    }
  });
});
