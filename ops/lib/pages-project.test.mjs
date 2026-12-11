import { describe, expect, it, vi } from "vitest";
import { PLATFORM_PROJECTS as CORE_LIST } from "../../packages/core/src/platform-projects.ts";
import { ensurePagesProject, PLATFORM_PROJECTS } from "./pages-project.mjs";

// Valores de relleno armados en tiempo de ejecución: ningún literal con forma de token real.
const TOKEN = "t".repeat(40);
const ACCOUNT = "a".repeat(32);
const BRANCH = "main";
const BASE = `https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/pages/projects`;

const ARGS = {
  accountId: ACCOUNT,
  token: TOKEN,
  project: "horno-del-barrio",
  branch: BRANCH,
};

function reply(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function project(name, over = {}) {
  return {
    success: true,
    result: {
      name,
      subdomain: `${name}.pages.dev`,
      production_branch: BRANCH,
      ...over,
    },
  };
}

/** Cloudflare falso: una respuesta por llamada, en orden, y apunta cada llamada. */
function fakeCloudflare(...responses) {
  const calls = [];
  const queue = [...responses];
  const fetchImpl = vi.fn(async (address, init) => {
    calls.push({ address: String(address), init });
    const next = queue.shift();
    if (!next) throw new Error("llamada inesperada");
    return next;
  });
  return { fetchImpl, calls };
}

describe("ensurePagesProject", () => {
  it("proyecto existente y bien: no crea nada", async () => {
    const { fetchImpl, calls } = fakeCloudflare(
      reply(200, project("horno-del-barrio")),
    );
    await expect(ensurePagesProject(ARGS, fetchImpl)).resolves.toEqual({
      created: false,
      subdomain: "horno-del-barrio.pages.dev",
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].address).toBe(`${BASE}/horno-del-barrio`);
    expect(calls[0].init.method ?? "GET").toBe("GET");
    expect(calls[0].init.headers.Authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("proyecto que no existe (404): lo crea con la rama y lo vuelve a leer", async () => {
    const { fetchImpl, calls } = fakeCloudflare(
      reply(404, { success: false, errors: [] }),
      reply(200, project("boutique-aurora")),
      reply(200, project("boutique-aurora")),
    );
    await expect(
      ensurePagesProject({ ...ARGS, project: "boutique-aurora" }, fetchImpl),
    ).resolves.toEqual({
      created: true,
      subdomain: "boutique-aurora.pages.dev",
    });
    expect(calls.map((c) => c.init.method ?? "GET")).toEqual([
      "GET",
      "POST",
      "GET",
    ]);
    expect(calls[1].address).toBe(BASE);
    expect(JSON.parse(calls[1].init.body)).toEqual({
      name: "boutique-aurora",
      production_branch: BRANCH,
    });
  });

  it("dirección ocupada (Cloudflare le puso otro subdominio): error claro", async () => {
    const { fetchImpl } = fakeCloudflare(
      reply(404, { success: false }),
      reply(200, project("boutique-aurora")),
      reply(
        200,
        project("boutique-aurora", {
          subdomain: "boutique-aurora-1x2.pages.dev",
        }),
      ),
    );
    await expect(
      ensurePagesProject({ ...ARGS, project: "boutique-aurora" }, fetchImpl),
    ).rejects.toThrow(
      "La dirección boutique-aurora.pages.dev ya está ocupada; cambia la web de la tienda a otro nombre",
    );
  });

  it("proyecto existente con otra rama de producción: error claro (Review Focus 4)", async () => {
    const { fetchImpl } = fakeCloudflare(
      reply(
        200,
        project("horno-del-barrio", { production_branch: "otra-rama" }),
      ),
    );
    await expect(ensurePagesProject(ARGS, fetchImpl)).rejects.toThrow(
      "El proyecto horno-del-barrio publica la rama otra-rama, no main: cámbiala en Cloudflare (Workers & Pages → horno-del-barrio → Settings → Branch control)",
    );
  });

  it("otro estado al consultar (403): error con el estado", async () => {
    const { fetchImpl } = fakeCloudflare(reply(403, { success: false }));
    await expect(ensurePagesProject(ARGS, fetchImpl)).rejects.toThrow(
      "No se pudo consultar el proyecto de Pages (HTTP 403)",
    );
  });

  it("falla al crear: error con el estado y sin releer", async () => {
    const { fetchImpl, calls } = fakeCloudflare(
      reply(404, { success: false }),
      reply(500, { success: false }),
    );
    await expect(ensurePagesProject(ARGS, fetchImpl)).rejects.toThrow(
      "No se pudo consultar el proyecto de Pages (HTTP 500)",
    );
    expect(calls).toHaveLength(2);
  });

  it("ningún error lleva el token", async () => {
    const cases = [
      [reply(403, { success: false, errors: [{ message: TOKEN }] })],
      [
        reply(
          200,
          project("horno-del-barrio", { production_branch: "otra-rama" }),
        ),
      ],
      [reply(404, {}), reply(500, {})],
    ];
    for (const responses of cases) {
      const { fetchImpl } = fakeCloudflare(...responses);
      const err = await ensurePagesProject(ARGS, fetchImpl).catch((e) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err.message).not.toContain(TOKEN);
    }
    const failing = vi.fn(async () => {
      throw new Error(`fallo con ${TOKEN}`);
    });
    const err = await ensurePagesProject(ARGS, failing).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).not.toContain(TOKEN);
  });
});

describe("proyectos de la plataforma", () => {
  it("nunca se despliega una tienda encima de ellos", async () => {
    const fetchImpl = vi.fn();
    for (const name of PLATFORM_PROJECTS) {
      await expect(
        ensurePagesProject({ ...ARGS, project: name }, fetchImpl),
      ).rejects.toThrow(/proyecto de la plataforma/);
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("la lista es la misma en el núcleo", () => {
    expect([...PLATFORM_PROJECTS].sort()).toEqual([...CORE_LIST].sort());
  });
});
