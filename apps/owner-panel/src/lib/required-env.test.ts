import { describe, expect, it } from "vitest";
import {
  assertPublicEnv,
  missingPublicEnv,
  REQUIRED_PUBLIC_ENV,
} from "./required-env.mjs";

const FULL = {
  PUBLIC_SUPABASE_URL: "https://example.test",
  PUBLIC_SUPABASE_PUBLISHABLE_KEY: "clave-publica-de-prueba",
  PUBLIC_OWNER_API_URL: "https://api.example.test",
};

describe("missingPublicEnv", () => {
  it("pide las tres variables públicas", () => {
    expect([...REQUIRED_PUBLIC_ENV].sort()).toEqual(Object.keys(FULL).sort());
  });
  it("con todas puestas no falta ninguna", () => {
    expect(missingPublicEnv(FULL)).toEqual([]);
  });
  it("lista las que faltan, vacías o solo con espacios", () => {
    expect(
      missingPublicEnv({
        PUBLIC_SUPABASE_URL: "  ",
        PUBLIC_OWNER_API_URL: "https://api.example.test",
      }),
    ).toEqual(["PUBLIC_SUPABASE_URL", "PUBLIC_SUPABASE_PUBLISHABLE_KEY"]);
  });
});

describe("assertPublicEnv", () => {
  it("no lanza si están todas", () => {
    expect(() => assertPublicEnv(FULL)).not.toThrow();
  });
  it("lanza un mensaje claro con los nombres que faltan", () => {
    expect(() => assertPublicEnv({})).toThrow(
      /PUBLIC_SUPABASE_URL.*PUBLIC_SUPABASE_PUBLISHABLE_KEY.*PUBLIC_OWNER_API_URL/s,
    );
  });
});
