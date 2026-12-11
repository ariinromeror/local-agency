import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeEnv } from "./fake-supabase.js";
import { ApiError } from "./http-errors.js";
import worker from "./index.js";
import {
  deleteTenant,
  getDeleteSummary,
  parseDeleteTenant,
} from "./tenant-delete.js";

const T = "11111111-1111-4111-8111-111111111111";
const U1 = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const U2 = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

type Call = { method: string; target: string; body: unknown };
type Handler = (c: Call) => Response | undefined;

/** Fake Supabase: lets a test answer some calls and gives sensible defaults to the rest. */
function stub(handler: Handler = () => undefined) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = new URL(String(url));
      const call: Call = {
        method: init?.method ?? "GET",
        target: u.pathname + u.search,
        body: init?.body ? JSON.parse(String(init.body)) : null,
      };
      calls.push(call);
      const custom = handler(call);
      if (custom) return custom;
      if (call.target === "/rest/v1/rpc/tenant_delete_check") {
        return new Response(null, { status: 204 });
      }
      if (call.target === "/rest/v1/rpc/delete_tenant") {
        return Response.json({ deleted: true });
      }
      if (call.target.startsWith("/storage/v1/object/list/")) {
        return Response.json([]);
      }
      return Response.json([]);
    }),
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

const fail = (message: string, status = 400) =>
  new Response(JSON.stringify({ message }), { status });

const names = (n: number, from = 0) =>
  Array.from({ length: n }, (_, i) => ({ name: `f${from + i}.jpg` }));

describe("parseDeleteTenant", () => {
  it("devuelve solo el texto de confirmación", () => {
    expect(parseDeleteTenant({ confirm: "Panadería Sol" })).toBe(
      "Panadería Sol",
    );
  });
  it.each([
    null,
    {},
    { confirm: "" },
    { confirm: 5 },
    { confirm: "x".repeat(201) },
  ])("rechaza %j con invalid_body", (raw) => {
    try {
      parseDeleteTenant(raw);
      throw new Error("did not throw");
    } catch (e) {
      expect(e).toBeInstanceOf(ApiError);
      expect((e as ApiError).code).toBe("invalid_body");
    }
  });
});

describe("getDeleteSummary", () => {
  it("pide el resumen del negocio de la URL y lo devuelve", async () => {
    const summary = {
      name: "Sol",
      slug: "sol",
      status: "paused",
      products: 3,
      photos: 2,
      orders: 1,
      payments: 0,
    };
    const calls = stub(() => Response.json(summary));
    expect(await getDeleteSummary(fakeEnv, T)).toEqual(summary);
    expect(calls[0]?.target).toBe("/rest/v1/rpc/tenant_delete_summary");
    expect(calls[0]?.body).toEqual({ p_tenant: T });
  });
  it("un negocio que no existe es 404", async () => {
    stub(() => fail("tenant_not_found"));
    await expect(getDeleteSummary(fakeEnv, T)).rejects.toMatchObject({
      code: "tenant_not_found",
      status: 404,
    });
  });
});

describe("deleteTenant: la comprobación va antes de tocar nada", () => {
  it.each([
    ["tenant_not_found", 404],
    ["tenant_protected", 403],
    ["tenant_not_paused", 409],
    ["confirm_mismatch", 409],
  ])("%s → %i y no toca fotos, base ni acceso", async (code, status) => {
    const calls = stub((c) =>
      c.target === "/rest/v1/rpc/tenant_delete_check" ? fail(code) : undefined,
    );
    await expect(deleteTenant(fakeEnv, T, "Sol")).rejects.toMatchObject({
      code,
      status,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.target).toBe("/rest/v1/rpc/tenant_delete_check");
  });
  it("manda el negocio de la URL y el nombre escrito, y nada más", async () => {
    const calls = stub();
    await deleteTenant(fakeEnv, T, "Sol");
    const check = calls.find((c) => c.target.endsWith("tenant_delete_check"));
    expect(check?.body).toEqual({ p_tenant: T, p_confirm: "Sol" });
    const del = calls.find((c) => c.target.endsWith("/delete_tenant"));
    expect(del?.body).toEqual({ p_tenant: T, p_confirm: "Sol" });
  });
  it("un error inesperado de la base no es un ApiError", async () => {
    stub(() => new Response("boom", { status: 500 }));
    const err = await deleteTenant(fakeEnv, T, "Sol").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(ApiError);
  });
});

describe("deleteTenant: la carpeta de fotos", () => {
  it("la borra en varias tandas hasta que no queda nada y cuenta las fotos", async () => {
    let round = 0;
    const calls = stub((c) => {
      if (c.target === "/storage/v1/object/list/catalog-photos") {
        round += 1;
        if (round === 1) return Response.json(names(100));
        if (round === 2) return Response.json(names(30, 100));
        return Response.json([]);
      }
      if (c.method === "DELETE" && c.target.startsWith("/storage/")) {
        return Response.json([]);
      }
      return undefined;
    });
    const out = await deleteTenant(fakeEnv, T, "Sol");
    expect(out.photos_removed).toBe(130);
    const deletes = calls.filter(
      (c) => c.method === "DELETE" && c.target.startsWith("/storage/"),
    );
    expect(deletes).toHaveLength(2);
    expect((deletes[0]?.body as { prefixes: string[] }).prefixes[0]).toBe(
      `${T}/f0.jpg`,
    );
    const list = calls.find((c) =>
      c.target.startsWith("/storage/v1/object/list/"),
    );
    expect(list?.body).toMatchObject({ prefix: T });
  });
  it("las fotos se borran ANTES de borrar la base", async () => {
    const calls = stub((c) =>
      c.target === "/storage/v1/object/list/catalog-photos" &&
      calls_so_far(calls, "list") === 1
        ? Response.json(names(1))
        : undefined,
    );
    await deleteTenant(fakeEnv, T, "Sol");
    const order = calls.map((c) => c.target);
    expect(order.indexOf("/storage/v1/object/catalog-photos")).toBeLessThan(
      order.indexOf("/rest/v1/rpc/delete_tenant"),
    );
  });
  it("si Storage falla a mitad, da error y NO borra la base", async () => {
    const calls = stub((c) => {
      if (c.target === "/storage/v1/object/list/catalog-photos") {
        return Response.json(names(5));
      }
      if (c.method === "DELETE") return new Response("boom", { status: 500 });
      return undefined;
    });
    await expect(deleteTenant(fakeEnv, T, "Sol")).rejects.toThrow();
    expect(calls.some((c) => c.target.endsWith("/delete_tenant"))).toBe(false);
  });
  it("si Storage no deja de devolver archivos, se rinde con error y no borra la base", async () => {
    const calls = stub((c) => {
      if (c.target === "/storage/v1/object/list/catalog-photos") {
        return Response.json(names(100));
      }
      if (c.method === "DELETE") return Response.json([]);
      return undefined;
    });
    await expect(deleteTenant(fakeEnv, T, "Sol")).rejects.toThrow();
    expect(calls.some((c) => c.target.endsWith("/delete_tenant"))).toBe(false);
  });
  it("un reintento termina el trabajo con lo que quedó", async () => {
    let first = true;
    stub((c) => {
      if (c.target === "/storage/v1/object/list/catalog-photos") {
        if (first) {
          first = false;
          return Response.json(names(2));
        }
        return Response.json([]);
      }
      return undefined;
    });
    const out = await deleteTenant(fakeEnv, T, "Sol");
    expect(out).toMatchObject({ deleted: true, photos_removed: 2 });
  });
});

/** Fake R2: a real-looking folder where `delete` removes keys and `list` pages by prefix. */
function fakeBucket(keys: string[], opts: { failDelete?: boolean } = {}) {
  const store = new Set(keys);
  const lists: { prefix: string | undefined; limit: number | undefined }[] = [];
  const deletes: string[][] = [];
  const bucket = {
    list: async (o: { prefix?: string; limit?: number }) => {
      lists.push({ prefix: o.prefix, limit: o.limit });
      const all = [...store].filter((k) => k.startsWith(o.prefix ?? ""));
      const page = all.slice(0, o.limit ?? 1000);
      return {
        objects: page.map((key) => ({ key })),
        truncated: all.length > page.length,
      };
    },
    delete: async (k: string | string[]) => {
      if (opts.failDelete) throw new Error("boom");
      const arr = Array.isArray(k) ? k : [k];
      deletes.push(arr);
      for (const key of arr) store.delete(key);
    },
  };
  return {
    env: { ...fakeEnv, MEDIA: bucket } as unknown as typeof fakeEnv,
    store,
    lists,
    deletes,
  };
}

const OTHER = "22222222-2222-4222-8222-222222222222";

describe("deleteTenant: la carpeta de R2", () => {
  const files = (n: number, tenant = T) =>
    Array.from({ length: n }, (_, i) => `${tenant}/${i}-a-800.webp`);

  it("la vacía en varias tandas, solo con el prefijo del negocio, y cuenta los archivos", async () => {
    const r2 = fakeBucket([...files(2500), ...files(5, OTHER)]);
    stub();
    const out = await deleteTenant(r2.env, T, "Sol");
    expect(out.photos_removed).toBe(2500);
    expect(r2.deletes.length).toBeGreaterThan(1);
    expect(r2.lists.every((l) => l.prefix === `${T}/`)).toBe(true);
    expect([...r2.store].every((k) => k.startsWith(`${OTHER}/`))).toBe(true);
  });
  it("va ANTES de borrar la base", async () => {
    const r2 = fakeBucket(files(3));
    const calls = stub();
    const seen: number[] = [];
    const del = r2.env.MEDIA!.delete.bind(r2.env.MEDIA);
    r2.env.MEDIA!.delete = async (k) => {
      seen.push(calls.length);
      await del(k);
    };
    await deleteTenant(r2.env, T, "Sol");
    const dbCall = calls.findIndex((c) => c.target.endsWith("/delete_tenant"));
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((n) => n <= dbCall)).toBe(true);
  });
  it("si R2 falla, da error y NO borra la base", async () => {
    const r2 = fakeBucket(files(3), { failDelete: true });
    const calls = stub();
    await expect(deleteTenant(r2.env, T, "Sol")).rejects.toThrow();
    expect(calls.some((c) => c.target.endsWith("/delete_tenant"))).toBe(false);
  });
  it("sin el binding MEDIA no se toca R2 (negocios anteriores a R2)", async () => {
    stub();
    const out = await deleteTenant(fakeEnv, T, "Sol");
    expect(out.deleted).toBe(true);
  });
});

function calls_so_far(calls: Call[], kind: "list"): number {
  return calls.filter(
    (c) =>
      kind === "list" && c.target === "/storage/v1/object/list/catalog-photos",
  ).length;
}

describe("deleteTenant: el acceso del dueño", () => {
  const members = (c: Call) =>
    c.method === "GET" &&
    c.target.startsWith("/rest/v1/tenant_members?tenant_id=eq.");
  const others = (u: string) => (c: Call) =>
    c.method === "GET" &&
    c.target.startsWith(`/rest/v1/tenant_members?user_id=eq.${u}`);

  it("se quita el usuario si este era su único negocio", async () => {
    const calls = stub((c) => {
      if (members(c)) return Response.json([{ user_id: U1 }]);
      if (others(U1)(c)) return Response.json([]);
      if (c.method === "DELETE" && c.target === `/auth/v1/admin/users/${U1}`) {
        return Response.json({});
      }
      return undefined;
    });
    const out = await deleteTenant(fakeEnv, T, "Sol");
    expect(out).toMatchObject({ owner_access: "removed", address: "none" });
    expect(calls.some((c) => c.target === `/auth/v1/admin/users/${U1}`)).toBe(
      true,
    );
  });
  it("se conserva si tiene otro negocio", async () => {
    const calls = stub((c) => {
      if (members(c)) return Response.json([{ user_id: U1 }]);
      if (others(U1)(c)) return Response.json([{ id: "m" }]);
      return undefined;
    });
    const out = await deleteTenant(fakeEnv, T, "Sol");
    expect(out.owner_access).toBe("kept");
    expect(calls.some((c) => c.target.startsWith("/auth/"))).toBe(false);
  });
  it("sin dueño dice «none» y no llama a Auth", async () => {
    const calls = stub();
    const out = await deleteTenant(fakeEnv, T, "Sol");
    expect(out.owner_access).toBe("none");
    expect(calls.some((c) => c.target.startsWith("/auth/"))).toBe(false);
  });
  it("el usuario se quita DESPUÉS de borrar la base", async () => {
    const calls = stub((c) => {
      if (members(c)) return Response.json([{ user_id: U1 }]);
      return undefined;
    });
    await deleteTenant(fakeEnv, T, "Sol");
    const order = calls.map((c) => c.target);
    expect(order.indexOf("/rest/v1/rpc/delete_tenant")).toBeLessThan(
      order.indexOf(`/auth/v1/admin/users/${U1}`),
    );
  });
  it("si Auth falla, el negocio ya se borró: responde «kept» sin error", async () => {
    stub((c) => {
      if (members(c)) return Response.json([{ user_id: U1 }, { user_id: U2 }]);
      if (c.method === "DELETE" && c.target.startsWith("/auth/")) {
        return new Response("boom", { status: 500 });
      }
      return undefined;
    });
    const out = await deleteTenant(fakeEnv, T, "Sol");
    expect(out.deleted).toBe(true);
    expect(out.owner_access).toBe("kept");
  });
});

describe("deleteTenant: la dirección de la tienda", () => {
  const withSite = (site_url: string | null) => ({
    getTenant: async () => ({ site_url }) as never,
  });

  it("con <código>.mimbri.com pide quitarla DESPUÉS de borrar y dice «queued»", async () => {
    const calls = stub();
    const dispatch = vi.fn(async () => undefined);
    const out = await deleteTenant(fakeEnv, T, "Sol", {
      ...withSite("https://sol.mimbri.com"),
      dispatchUnpublish: dispatch,
    });
    expect(out.address).toBe("queued");
    expect(dispatch).toHaveBeenCalledWith(fakeEnv, {
      project: "sol",
      siteUrl: "https://sol.mimbri.com",
    });
    expect(calls.some((c) => c.target.endsWith("/delete_tenant"))).toBe(true);
  });
  it.each([
    ["pages.dev", "https://sol.pages.dev"],
    ["sin dirección", null],
    ["una ajena", "https://tienda.example.com"],
  ])("con %s no pide nada y dice «none»", async (_label, site) => {
    stub();
    const dispatch = vi.fn(async () => undefined);
    const out = await deleteTenant(fakeEnv, T, "Sol", {
      ...withSite(site),
      dispatchUnpublish: dispatch,
    });
    expect(out.address).toBe("none");
    expect(dispatch).not.toHaveBeenCalled();
  });
  it("si no se pudo lanzar, el negocio ya se borró: «failed» sin error", async () => {
    stub();
    const out = await deleteTenant(fakeEnv, T, "Sol", {
      ...withSite("https://sol.mimbri.com"),
      dispatchUnpublish: async () => {
        throw new Error("github_dispatch_failed_404");
      },
    });
    expect(out).toMatchObject({ deleted: true, address: "failed" });
  });
  it("no pide quitar nada si la comprobación falla", async () => {
    stub((c) =>
      c.target.endsWith("tenant_delete_check")
        ? fail("tenant_not_paused")
        : undefined,
    );
    const dispatch = vi.fn(async () => undefined);
    await expect(
      deleteTenant(fakeEnv, T, "Sol", {
        ...withSite("https://sol.mimbri.com"),
        dispatchUnpublish: dispatch,
      }),
    ).rejects.toMatchObject({ code: "tenant_not_paused" });
    expect(dispatch).not.toHaveBeenCalled();
  });
});

describe("rutas /tenants/:id", () => {
  const ORIGIN = "https://crm-agencia.pages.dev";
  const routeEnv = {
    ...fakeEnv,
    AGENCY_API_AUTH_MODE: "origin-only",
    AGENCY_DASHBOARD_ORIGINS: ORIGIN,
  } as typeof fakeEnv;
  const call = (method: string, path: string, body?: unknown) =>
    worker.fetch(
      new Request(`https://api.example${path}`, {
        method,
        headers: { "content-type": "application/json", origin: ORIGIN },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      routeEnv,
    );

  it("GET delete-summary devuelve el resumen", async () => {
    stub(() => Response.json({ name: "Sol", products: 1 }));
    const res = await call("GET", `/tenants/${T}/delete-summary`);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ name: "Sol" });
  });
  it("DELETE con el nombre borra y responde con el resultado", async () => {
    stub();
    const res = await call("DELETE", `/tenants/${T}`, { confirm: "Sol" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      deleted: true,
      photos_removed: 0,
      owner_access: "none",
      address: "none",
    });
  });
  it("DELETE sin cuerpo válido es 400 y no toca nada", async () => {
    const calls = stub();
    const res = await call("DELETE", `/tenants/${T}`, { confirm: "" });
    expect(res.status).toBe(400);
    expect(calls).toHaveLength(0);
  });
  it("el negocio activo es 409 con el código y sin datos del cliente", async () => {
    stub((c) =>
      c.target.endsWith("tenant_delete_check")
        ? fail("tenant_not_paused")
        : undefined,
    );
    const res = await call("DELETE", `/tenants/${T}`, { confirm: "Sol" });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "tenant_not_paused" });
  });
  it("DELETE no existe en otras rutas del negocio", async () => {
    const calls = stub();
    const res = await call("DELETE", `/tenants/${T}/catalog`, {});
    expect(res.status).toBe(404);
    expect(calls).toHaveLength(0);
  });
});
