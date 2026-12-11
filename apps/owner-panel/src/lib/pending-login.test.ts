import { describe, expect, it } from "vitest";
import {
  clearPendingLogin,
  readPendingLogin,
  savePendingLogin,
} from "./pending-login";

const MINUTE = 60_000;

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

describe("pending-login", () => {
  it("guarda el correo (normalizado) y lo devuelve mientras no pasen 15 minutos", () => {
    const s = memoryStorage();
    savePendingLogin(s, " Ana@Gmail.COM ", 1_000);
    expect(readPendingLogin(s, 1_000 + 5 * MINUTE)).toEqual({
      email: "ana@gmail.com",
      sentAt: 1_000,
    });
  });

  it("a los 15 minutos exactos todavía vale", () => {
    const s = memoryStorage();
    savePendingLogin(s, "ana@gmail.com", 0);
    expect(readPendingLogin(s, 15 * MINUTE)).not.toBeNull();
  });

  it("pasados los 15 minutos da null y borra lo guardado", () => {
    const s = memoryStorage();
    savePendingLogin(s, "ana@gmail.com", 0);
    expect(readPendingLogin(s, 15 * MINUTE + 1)).toBeNull();
    expect(s.data.size).toBe(0);
  });

  it("no hay nada guardado: null", () => {
    expect(readPendingLogin(memoryStorage(), 5)).toBeNull();
  });

  it.each([
    ["JSON roto", "{no"],
    ["sin correo", JSON.stringify({ sentAt: 1 })],
    ["correo sin arroba", JSON.stringify({ email: "ana", sentAt: 1 })],
    [
      "fecha que no es número",
      JSON.stringify({ email: "a@b.co", sentAt: "ayer" }),
    ],
    [
      "fecha del futuro",
      JSON.stringify({ email: "a@b.co", sentAt: 9_999_999 }),
    ],
    ["un número suelto", "42"],
  ])("lo guardado raro (%s) da null y se borra", (_name, raw) => {
    const s = memoryStorage();
    s.setItem("panel-login-pending", raw);
    expect(readPendingLogin(s, 1_000)).toBeNull();
    expect(s.data.size).toBe(0);
  });

  it("clearPendingLogin lo borra", () => {
    const s = memoryStorage();
    savePendingLogin(s, "ana@gmail.com", 0);
    clearPendingLogin(s);
    expect(s.data.size).toBe(0);
  });

  it("un storage que lanza (modo privado) no rompe nada", () => {
    const rota = {
      getItem: () => {
        throw new Error("bloqueado");
      },
      setItem: () => {
        throw new Error("bloqueado");
      },
      removeItem: () => {
        throw new Error("bloqueado");
      },
    };
    expect(() => savePendingLogin(rota, "a@b.co", 0)).not.toThrow();
    expect(readPendingLogin(rota, 0)).toBeNull();
    expect(() => clearPendingLogin(rota)).not.toThrow();
  });
});
