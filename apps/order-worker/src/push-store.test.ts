import { describe, expect, it, vi } from "vitest";
import {
  countNewOrders,
  listPushTargets,
  recordPushOutcomes,
} from "./push-store.js";

const env = {
  SUPABASE_URL: "https://proj.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "k".repeat(32),
};
const T = "11111111-1111-4111-8111-111111111111";

function falso(answer: () => Response) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return answer();
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

describe("listPushTargets", () => {
  it("lee solo los aparatos del negocio, máximo 5, los más recientes", async () => {
    const { fetchImpl, calls } = falso(() =>
      Response.json([
        {
          id: "a",
          endpoint: "https://web.push.apple.com/1",
          p256dh: "p",
          auth: "q",
          extra: 1,
        },
      ]),
    );
    const got = await listPushTargets(env, T, fetchImpl);
    expect(got).toEqual([
      {
        id: "a",
        endpoint: "https://web.push.apple.com/1",
        p256dh: "p",
        auth: "q",
      },
    ]);
    const url = calls[0]!.url;
    expect(url).toContain("/rest/v1/push_subscriptions?");
    expect(url).toContain(`tenant_id=eq.${T}`);
    expect(url).toContain("limit=5");
    expect(url).toContain("order=created_at.desc");
    expect(url).toContain("select=id,endpoint,p256dh,auth");
  });

  it("sin configuración o con error de la base devuelve vacío y no lanza", async () => {
    expect(
      await listPushTargets({}, T, falso(() => Response.json([])).fetchImpl),
    ).toEqual([]);
    expect(
      await listPushTargets(
        env,
        T,
        falso(() => new Response("x", { status: 500 })).fetchImpl,
      ),
    ).toEqual([]);
    const lanza = (async () => {
      throw new Error("red");
    }) as unknown as typeof fetch;
    expect(await listPushTargets(env, T, lanza)).toEqual([]);
  });

  it("descarta filas que no tienen forma de aparato", async () => {
    const { fetchImpl } = falso(() => Response.json([{ id: 1 }, null, "x"]));
    expect(await listPushTargets(env, T, fetchImpl)).toEqual([]);
  });

  it("un negocio que no es un uuid no consulta nada", async () => {
    const { fetchImpl, calls } = falso(() => Response.json([]));
    expect(await listPushTargets(env, "no-uuid", fetchImpl)).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});

describe("recordPushOutcomes", () => {
  it("anota los éxitos, los fallos y borra los gone", async () => {
    const { fetchImpl, calls } = falso(
      () => new Response(null, { status: 204 }),
    );
    await recordPushOutcomes(
      env,
      [
        { id: "ok1", ok: true, status: 201, gone: false },
        { id: "ok2", ok: true, status: 201, gone: false },
        { id: "mal", ok: false, status: 500, gone: false },
        { id: "viejo", ok: false, status: 410, gone: true },
      ],
      fetchImpl,
    );
    expect(calls).toHaveLength(3);
    const por = (m: string, trozo: string) =>
      calls.find((c) => c.init.method === m && c.url.includes(trozo));
    const exito = por("PATCH", "id=in.(ok1,ok2)");
    expect(JSON.parse(String(exito!.init.body))).toHaveProperty(
      "last_success_at",
    );
    const fallo = por("PATCH", "id=in.(mal)");
    expect(JSON.parse(String(fallo!.init.body))).toHaveProperty(
      "last_failure_at",
    );
    expect(por("DELETE", "id=in.(viejo)")).toBeDefined();
  });

  it("sin resultados no llama a la base; sin configuración o con error no lanza", async () => {
    const { fetchImpl, calls } = falso(
      () => new Response(null, { status: 204 }),
    );
    await recordPushOutcomes(env, [], fetchImpl);
    expect(calls).toHaveLength(0);
    await recordPushOutcomes(
      {},
      [{ id: "a", ok: true, status: 201, gone: false }],
      fetchImpl,
    );
    expect(calls).toHaveLength(0);
    const lanza = vi.fn(async () => {
      throw new Error("red");
    }) as unknown as typeof fetch;
    await expect(
      recordPushOutcomes(
        env,
        [{ id: "a", ok: true, status: 201, gone: false }],
        lanza,
      ),
    ).resolves.toBeUndefined();
  });

  it("ignora ids que no son uuid o texto seguro (no se cuelan en la dirección)", async () => {
    const { fetchImpl, calls } = falso(
      () => new Response(null, { status: 204 }),
    );
    await recordPushOutcomes(
      env,
      [{ id: "a),tenant_id=neq.(x", ok: true, status: 201, gone: false }],
      fetchImpl,
    );
    expect(calls).toHaveLength(0);
  });
});

describe("countNewOrders", () => {
  it("cuenta solo los pedidos «recibido» de ese negocio, leyendo el total de la cabecera", async () => {
    const { fetchImpl, calls } = falso(
      () =>
        new Response("[]", {
          status: 206,
          headers: { "content-range": "0-0/7" },
        }),
    );
    expect(await countNewOrders(env, T, fetchImpl)).toBe(7);
    const url = calls[0]!.url;
    expect(url).toContain(`/rest/v1/orders?`);
    expect(url).toContain(`tenant_id=eq.${T}`);
    expect(url).toContain("status=eq.recibido");
    const h = calls[0]!.init.headers as Record<string, string>;
    expect(h["prefer"]).toBe("count=exact");
  });

  it("devuelve null si falla, si no hay cabecera o si el negocio no es un uuid", async () => {
    expect(
      await countNewOrders(
        env,
        T,
        falso(() => new Response("x", { status: 500 })).fetchImpl,
      ),
    ).toBeNull();
    expect(
      await countNewOrders(env, T, falso(() => new Response("[]")).fetchImpl),
    ).toBeNull();
    expect(
      await countNewOrders(
        env,
        "no-uuid",
        falso(() => new Response("[]")).fetchImpl,
      ),
    ).toBeNull();
  });
});
