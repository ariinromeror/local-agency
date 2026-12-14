import { describe, expect, it, vi } from "vitest";
import { OwnerApiError } from "./api";
import { clearReadCache } from "./cache-clear";
import { cachedGet, type CacheDeps } from "./read-cache";

function fakeStorage(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, v),
  };
}

function makeDeps(
  storage: Storage,
  userId: string | null,
  fetchJson: () => Promise<unknown>,
): CacheDeps {
  return {
    storage,
    getUserId: async () => userId,
    fetchJson: fetchJson as CacheDeps["fetchJson"],
  };
}

describe("cachedGet", () => {
  it("entrega lo guardado y luego lo nuevo", async () => {
    const storage = fakeStorage();
    await cachedGet(
      "/x",
      () => {},
      makeDeps(storage, "u1", async () => "A"),
    );
    const calls: [unknown, boolean][] = [];
    await cachedGet(
      "/x",
      (d, fresh) => calls.push([d, fresh]),
      makeDeps(storage, "u1", async () => "B"),
    );
    expect(calls).toEqual([
      ["A", false],
      ["B", true],
    ]);
  });

  it("ignoreStored no enseña lo guardado, pero sí guarda lo nuevo", async () => {
    const storage = fakeStorage();
    await cachedGet(
      "/x",
      () => {},
      makeDeps(storage, "u1", async () => "A"),
    );
    const calls: [unknown, boolean][] = [];
    await cachedGet(
      "/x",
      (d, f) => calls.push([d, f]),
      makeDeps(storage, "u1", async () => "B"),
      { ignoreStored: true },
    );
    expect(calls).toEqual([["B", true]]);
    const again: unknown[] = [];
    await cachedGet(
      "/x",
      (d) => again.push(d),
      makeDeps(storage, "u1", async () => "C"),
    );
    expect(again[0]).toBe("B");
  });

  it("sin nada guardado solo entrega lo nuevo", async () => {
    const calls: [unknown, boolean][] = [];
    await cachedGet(
      "/x",
      (d, fresh) => calls.push([d, fresh]),
      makeDeps(fakeStorage(), "u1", async () => "B"),
    );
    expect(calls).toEqual([["B", true]]);
  });

  it("otra cuenta no ve lo guardado", async () => {
    const storage = fakeStorage();
    await cachedGet(
      "/x",
      () => {},
      makeDeps(storage, "u1", async () => "A"),
    );
    const calls: [unknown, boolean][] = [];
    await cachedGet(
      "/x",
      (d, fresh) => calls.push([d, fresh]),
      makeDeps(storage, "u2", async () => "B"),
    );
    expect(calls).toEqual([["B", true]]);
  });

  it("sin sesión local no guarda nada", async () => {
    const storage = fakeStorage();
    await cachedGet(
      "/x",
      () => {},
      makeDeps(storage, null, async () => "A"),
    );
    expect(storage.length).toBe(0);
  });

  it("sin red con guardado no lanza; sin guardado lanza offline", async () => {
    const storage = fakeStorage();
    await cachedGet(
      "/x",
      () => {},
      makeDeps(storage, "u1", async () => "A"),
    );
    const offline = async () => {
      throw new OwnerApiError("offline", 0);
    };
    const calls: [unknown, boolean][] = [];
    await expect(
      cachedGet(
        "/x",
        (d, f) => calls.push([d, f]),
        makeDeps(storage, "u1", offline),
      ),
    ).resolves.toBeUndefined();
    expect(calls).toEqual([["A", false]]);
    await expect(
      cachedGet("/y", () => {}, makeDeps(storage, "u1", offline)),
    ).rejects.toMatchObject({ code: "offline" });
  });

  it("un error de sesión (401) sí se propaga aunque haya guardado", async () => {
    const storage = fakeStorage();
    await cachedGet(
      "/x",
      () => {},
      makeDeps(storage, "u1", async () => "A"),
    );
    const unauth = vi.fn(async () => {
      throw new OwnerApiError("unauthorized", 401);
    });
    await expect(
      cachedGet("/x", () => {}, makeDeps(storage, "u1", unauth)),
    ).rejects.toMatchObject({ code: "unauthorized" });
  });

  it("clearReadCache borra solo claves panel-cache:", async () => {
    const storage = fakeStorage();
    await cachedGet(
      "/x",
      () => {},
      makeDeps(storage, "u1", async () => "A"),
    );
    storage.setItem("otra", "1");
    clearReadCache(storage);
    expect(storage.getItem("otra")).toBe("1");
    expect(storage.length).toBe(1);
  });

  it("clearReadCache también borra el borrador de la lista de la compra", () => {
    const storage = fakeStorage();
    storage.setItem("shopping-draft:v1:u1", "{}");
    storage.setItem("otra", "1");
    clearReadCache(storage);
    expect(storage.getItem("shopping-draft:v1:u1")).toBeNull();
    expect(storage.getItem("otra")).toBe("1");
  });

  it("una respuesta que llega después de salir no vuelve a guardar nada", async () => {
    const storage = fakeStorage();
    let release: (v: string) => void = () => {};
    const slow = () => new Promise<string>((r) => (release = r));
    const calls: unknown[] = [];
    const p = cachedGet(
      "/x",
      (d) => calls.push(d),
      makeDeps(storage, "u1", slow),
    );
    await new Promise((r) => setTimeout(r, 0));
    clearReadCache(storage); // el usuario sale de la cuenta
    release("TARDE");
    await p;
    expect(storage.length).toBe(0);
    expect(calls).toEqual([]);
  });
});
