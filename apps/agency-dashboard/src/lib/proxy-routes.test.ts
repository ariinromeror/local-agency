import { afterEach, describe, expect, it, vi } from "vitest";
import { onRequest } from "../../functions/api/[[path]]";

const ID = "d0bf831a-5b8c-43bb-b6e7-e23f08d1b370";
const env = {
  AGENCY_API_ORIGIN: "https://agency-api.example.workers.dev",
  CF_ACCESS_CLIENT_ID: "id",
  CF_ACCESS_CLIENT_SECRET: "secret",
};

async function call(method: string, path: string): Promise<Response> {
  return onRequest({
    request: new Request(`https://crm.example.pages.dev/api${path}`, {
      method,
      headers:
        method === "GET" ? {} : { Origin: "https://crm.example.pages.dev" },
      body: method === "GET" ? undefined : "{}",
    }),
    env,
    params: { path: path.replace(/^\//, "").split("/") },
  });
}

afterEach(() => vi.unstubAllGlobals());

describe("proxy del CRM: rutas permitidas", () => {
  it.each([
    ["POST", `/tenants/${ID}/alta/check`],
    ["POST", `/tenants/${ID}/alta/confirm`],
    ["GET", `/tenants/${ID}/owner`],
    ["POST", `/tenants/${ID}/owner`],
    ["PATCH", `/tenants/${ID}/owner`],
    ["GET", `/tenants/${ID}/catalog`],
    ["POST", `/tenants/${ID}/catalog/import`],
    ["POST", `/tenants/${ID}/catalog/photo-upload`],
    ["POST", `/tenants/${ID}/catalog/delete`],
    ["GET", `/tenants/${ID}/delete-summary`],
    ["GET", `/tenants/${ID}/restaurant`],
    ["DELETE", `/tenants/${ID}`],
    ["POST", `/tenants/${ID}/domain`],
    ["GET", "/usage"],
  ])("deja pasar %s %s hacia agency-api", async (method, path) => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const res = await call(method, path);

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("no deja borrar el acceso del dueño desde el CRM", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const res = await call("DELETE", `/tenants/${ID}/owner`);

    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sigue cerrando rutas que no están en la lista", async () => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const res = await call("GET", `/tenants/${ID}/alta/check`);

    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("proxy del CRM: catálogo del negocio", () => {
  it.each([
    ["DELETE", `/tenants/${ID}/catalog`],
    ["DELETE", `/tenants/${ID}/catalog/delete`],
    ["DELETE", "/tenants"],
    ["DELETE", `/tenants/${ID}/payments`],
    ["DELETE", `/tenants/${ID}/delete-summary`],
    ["POST", `/tenants/${ID}/delete-summary`],
    ["POST", `/tenants/${ID}/restaurant`],
    ["DELETE", `/tenants/${ID}/restaurant`],
    ["DELETE", `/tenants/${ID}/extra`],
    ["POST", `/tenants/${ID}`],
    ["GET", `/tenants/${ID}/catalog/delete`],
    ["POST", `/tenants/${ID}/catalog/delete/extra`],
    ["PUT", `/tenants/${ID}/catalog/ROPA-001`],
    ["GET", `/tenants/${ID}/catalog/import`],
    ["POST", `/tenants/${ID}/catalog`],
    ["POST", `/tenants/${ID}/catalog/photo-upload/extra`],
  ])("sigue cerrando %s %s", async (method, path) => {
    const fetchMock = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const res = await call(method, path);

    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
