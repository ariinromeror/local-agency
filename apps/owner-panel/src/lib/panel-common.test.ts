import { describe, expect, it, vi } from "vitest";
import { OwnerApiError } from "./api";
import {
  applyFailure,
  classifyError,
  countText,
  type Bands,
  type Flags,
} from "./panel-common";

describe("classifyError", () => {
  it("sin conexión", () => {
    expect(classifyError(new OwnerApiError("offline", 0))).toEqual({
      kind: "offline",
    });
  });
  it("401 ya lo maneja ownerFetch", () => {
    expect(classifyError(new OwnerApiError("unauthorized", 401))).toEqual({
      kind: "unauthorized",
    });
  });
  it("cuenta sin negocio o con varios: solo su mensaje", () => {
    for (const code of ["account_not_linked", "account_multiple_tenants"]) {
      const res = classifyError(new OwnerApiError(code, 403));
      expect(res.kind).toBe("blocked");
    }
  });
  it("solo lectura", () => {
    expect(classifyError(new OwnerApiError("tenant_read_only", 403))).toEqual({
      kind: "readonly",
    });
  });
  it("503 y request_failed dan el texto genérico", () => {
    const a = classifyError(new OwnerApiError("service_unavailable", 503));
    const b = classifyError(new OwnerApiError("request_failed", 500));
    expect(a.kind).toBe("error");
    expect(a).toEqual(b);
    expect(a.kind === "error" && a.text).toContain("Algo falló");
  });
  it("un error cualquiera también es genérico", () => {
    expect(classifyError(new Error("boom")).kind).toBe("error");
  });
});

describe("countText", () => {
  it("si hay más, «50+»; si no, el número", () => {
    expect(countText(3, false)).toBe("3");
    expect(countText(50, false)).toBe("50");
    expect(countText(50, true)).toBe("50+");
  });
});

describe("applyFailure", () => {
  const setup = () => {
    const flags: Flags = { offline: false, readOnly: false, blocked: false };
    const bands: Bands = {
      setOffline: vi.fn(),
      setReadOnly: vi.fn(),
      setError: vi.fn(),
    };
    const showShell = vi.fn();
    return { flags, bands, showShell };
  };

  it("cuenta desligada: bloquea, limpia los datos y muestra solo su mensaje", () => {
    for (const code of ["account_not_linked", "account_multiple_tenants"]) {
      const { flags, bands, showShell } = setup();
      const failure = classifyError(new OwnerApiError(code, 403));
      const res = applyFailure(failure, flags, bands, showShell);
      expect(res.clearData).toBe(true);
      expect(flags.blocked).toBe(true);
      expect(showShell).toHaveBeenCalledTimes(1);
      expect(showShell.mock.calls[0]![0]).toContain("Escribe a la agencia");
      expect(bands.setError).toHaveBeenCalledWith(null);
    }
  });
  it("sin conexión y solo lectura solo encienden su bandera", () => {
    const a = setup();
    expect(
      applyFailure({ kind: "offline" }, a.flags, a.bands, a.showShell),
    ).toEqual({ clearData: false });
    expect(a.flags).toEqual({ offline: true, readOnly: false, blocked: false });
    const b = setup();
    applyFailure({ kind: "readonly" }, b.flags, b.bands, b.showShell);
    expect(b.flags).toEqual({ offline: false, readOnly: true, blocked: false });
    expect(b.showShell).not.toHaveBeenCalled();
  });
  it("un error genérico va a la banda con «Reintentar»", () => {
    const { flags, bands, showShell } = setup();
    applyFailure(
      { kind: "error", text: "Algo falló" },
      flags,
      bands,
      showShell,
    );
    expect(bands.setError).toHaveBeenCalledWith("Algo falló");
    expect(flags.blocked).toBe(false);
    expect(showShell).not.toHaveBeenCalled();
  });
  it("401 no hace nada (ya se va a /entrar)", () => {
    const { flags, bands, showShell } = setup();
    expect(
      applyFailure({ kind: "unauthorized" }, flags, bands, showShell),
    ).toEqual({ clearData: false });
    expect(flags).toEqual({ offline: false, readOnly: false, blocked: false });
    expect(bands.setError).not.toHaveBeenCalled();
  });
});
