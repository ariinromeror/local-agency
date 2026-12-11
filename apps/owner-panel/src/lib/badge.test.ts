import { describe, expect, it, vi } from "vitest";
import { syncBadge } from "./badge";

describe("syncBadge", () => {
  it("con pedidos por ver pone el número en el ícono", async () => {
    const setAppBadge = vi.fn(async () => {});
    await syncBadge(3, { setAppBadge, clearAppBadge: vi.fn(async () => {}) });
    expect(setAppBadge).toHaveBeenCalledWith(3);
  });

  it("sin pedidos limpia el número", async () => {
    const clearAppBadge = vi.fn(async () => {});
    const setAppBadge = vi.fn(async () => {});
    await syncBadge(0, { setAppBadge, clearAppBadge });
    expect(clearAppBadge).toHaveBeenCalled();
    expect(setAppBadge).not.toHaveBeenCalled();
  });

  it("sin la API del navegador no hace nada ni lanza", async () => {
    await expect(syncBadge(2, {})).resolves.toBeUndefined();
  });

  it("si la API lanza, no lanza", async () => {
    const setAppBadge = vi.fn(async () => {
      throw new Error("sin permiso");
    });
    await expect(syncBadge(2, { setAppBadge })).resolves.toBeUndefined();
  });

  it("un número raro (negativo, decimal, NaN) cuenta como cero", async () => {
    const clearAppBadge = vi.fn(async () => {});
    await syncBadge(-1, { clearAppBadge });
    await syncBadge(Number.NaN, { clearAppBadge });
    expect(clearAppBadge).toHaveBeenCalledTimes(2);
  });
});
