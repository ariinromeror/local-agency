import { describe, expect, it, vi } from "vitest";
import { fakeEnv } from "./fake-supabase.js";
import { ApiError, badRequest, unprocessable } from "./http-errors.js";
import {
  RESERVED_STORE_LABELS,
  parseDomainRequest,
  setStoreDomain,
} from "./store-domain.js";

const TENANT = "11111111-1111-4111-8111-111111111111";

describe("parseDomainRequest", () => {
  it("acepta una etiqueta válida y la pasa a minúsculas", () => {
    expect(parseDomainRequest({ label: "horno" })).toEqual({ label: "horno" });
    expect(parseDomainRequest({ label: " Horno " })).toEqual({
      label: "horno",
    });
  });

  it.each(["panel", "www", "api"])("rechaza la reservada %s", (label) => {
    expect(() => parseDomainRequest({ label })).toThrow(
      "reserved_domain_label",
    );
  });

  it.each(["-x", "a", "con espacio", "a".repeat(60), "x-", "", 5, undefined])(
    "rechaza la inválida %s",
    (label) => {
      expect(() => parseDomainRequest({ label })).toThrow(
        "invalid_domain_label",
      );
    },
  );

  it("rechaza un cuerpo que no es objeto", () => {
    expect(() => parseDomainRequest(null)).toThrow("invalid_domain_label");
  });

  it("tiene reservadas las mismas que ops", () => {
    expect(RESERVED_STORE_LABELS.has("www")).toBe(true);
  });
});

describe("setStoreDomain", () => {
  it("guarda la dirección y publica una vez", async () => {
    const patch = vi.fn(async () => ({}) as never);
    const publish = vi.fn(async () => ({ status: "queued" }) as never);
    const out = await setStoreDomain(
      fakeEnv,
      TENANT,
      { label: "Horno" },
      { patch, publish },
    );
    expect(patch).toHaveBeenCalledWith(fakeEnv, TENANT, {
      site_url: "https://horno.mimbri.com",
    });
    expect(publish).toHaveBeenCalledTimes(1);
    expect(out).toEqual({
      site_url: "https://horno.mimbri.com",
      publish: { status: "queued" },
      publish_error: null,
    });
  });

  it("dirección usada por otro negocio: 409 domain_taken y no publica", async () => {
    const patch = vi.fn(async () => {
      throw badRequest("invalid_site_url_in_use");
    });
    const publish = vi.fn();
    const err = await setStoreDomain(
      fakeEnv,
      TENANT,
      { label: "horno" },
      { patch, publish },
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect((err as ApiError).status).toBe(409);
    expect((err as ApiError).code).toBe("domain_taken");
    expect(publish).not.toHaveBeenCalled();
  });

  it("sin productos: la dirección queda guardada y se informa el bloqueo", async () => {
    const patch = vi.fn(async () => ({}) as never);
    const publish = vi.fn(async () => {
      throw unprocessable("publish_blocked_catalog_empty");
    });
    const out = await setStoreDomain(
      fakeEnv,
      TENANT,
      { label: "horno" },
      { patch, publish },
    );
    expect(out).toEqual({
      site_url: "https://horno.mimbri.com",
      publish: null,
      publish_error: "publish_blocked_catalog_empty",
    });
  });

  it("un fallo inesperado al publicar no se traga", async () => {
    const patch = vi.fn(async () => ({}) as never);
    const publish = vi.fn(async () => {
      throw new Error("boom");
    });
    await expect(
      setStoreDomain(fakeEnv, TENANT, { label: "horno" }, { patch, publish }),
    ).rejects.toThrow("boom");
  });
});
