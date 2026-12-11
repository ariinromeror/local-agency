import { describe, expect, it, vi } from "vitest";
import { notifyOrderPush, type PushNotifyDeps } from "./push-notify.js";
import type { PushOutcome, PushTarget } from "./web-push.js";

const T = "11111111-1111-4111-8111-111111111111";
const env = {
  SUPABASE_URL: "https://proj.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "k".repeat(32),
  VAPID_PRIVATE_KEY: "llave-privada-de-prueba",
  VAPID_SUBJECT: "https://panel.mimbri.com",
};
const input = {
  tenantId: T,
  storeName: "Horno del Barrio",
  orderCode: "PED-ABC12345",
};

const target = (id: string): PushTarget => ({
  id,
  endpoint: `https://web.push.apple.com/${id}`,
  p256dh: "p".repeat(87),
  auth: "a".repeat(22),
});

function make(
  targets: PushTarget[],
  statusOf: (id: string) => number = () => 201,
) {
  const sent: string[] = [];
  const payloads: unknown[] = [];
  let running = 0;
  let maxRunning = 0;
  const deps: PushNotifyDeps = {
    listTargets: vi.fn(async () => targets),
    send: vi.fn(async ({ target: t, payload }) => {
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      await new Promise((r) => setTimeout(r, 1));
      running -= 1;
      sent.push(t.id);
      payloads.push(payload);
      const status = statusOf(t.id);
      return {
        id: t.id,
        ok: status >= 200 && status < 300,
        status,
        gone: status === 404 || status === 410,
      } satisfies PushOutcome;
    }),
    record: vi.fn(async () => {}),
    logEvent: vi.fn(async () => {}),
  };
  return { deps, sent, payloads, maxRunning: () => maxRunning };
}

describe("notifyOrderPush", () => {
  it("el aviso trae cuántos pedidos nuevos tiene el negocio (para el número del ícono)", async () => {
    const { deps, payloads } = make([target("a")]);
    deps.countNew = vi.fn(async () => 4);
    await notifyOrderPush(deps, env, input);
    expect(deps.countNew).toHaveBeenCalledWith(env, T);
    expect((payloads[0] as { count?: number }).count).toBe(4);
  });

  it("si el conteo falla, el aviso sale igual y sin conteo", async () => {
    const { deps, payloads } = make([target("a")]);
    deps.countNew = vi.fn(async () => {
      throw new Error("boom");
    });
    await notifyOrderPush(deps, env, input);
    expect(payloads).toHaveLength(1);
    expect(payloads[0]).not.toHaveProperty("count");
  });

  it("sin aparatos no envía nada", async () => {
    const { deps } = make([]);
    await notifyOrderPush(deps, env, input);
    expect(deps.send).not.toHaveBeenCalled();
    expect(deps.record).not.toHaveBeenCalled();
  });

  it("envía de uno en uno y en orden, con el texto del pedido", async () => {
    const m = make([target("a"), target("b"), target("c")]);
    await notifyOrderPush(m.deps, env, input);
    expect(m.sent).toEqual(["a", "b", "c"]);
    expect(m.maxRunning()).toBe(1);
    expect(m.payloads[0]).toEqual({
      title: "Nuevo pedido PED-ABC12345",
      body: "Horno del Barrio",
      url: "/pedidos#PED-ABC12345",
      code: "PED-ABC12345",
    });
    expect(m.deps.send).toHaveBeenCalledWith(
      expect.objectContaining({
        privateKeyB64: "llave-privada-de-prueba",
        subject: "https://panel.mimbri.com",
      }),
    );
    expect(m.deps.record).toHaveBeenCalledTimes(1);
    expect(m.deps.logEvent).not.toHaveBeenCalled();
  });

  it("sin VAPID_PRIVATE_KEY no hace nada y no lanza", async () => {
    const { VAPID_PRIVATE_KEY: _x, ...sinClave } = env;
    const m = make([target("a")]);
    await expect(
      notifyOrderPush(m.deps, sinClave, input),
    ).resolves.toBeUndefined();
    expect(m.deps.listTargets).not.toHaveBeenCalled();
    expect(m.deps.send).not.toHaveBeenCalled();
  });

  it("sin VAPID_SUBJECT usa el contacto por defecto", async () => {
    const { VAPID_SUBJECT: _x, ...sinSubject } = env;
    const m = make([target("a")]);
    await notifyOrderPush(m.deps, sinSubject, input);
    expect(m.deps.send).toHaveBeenCalledWith(
      expect.objectContaining({ subject: "https://panel.mimbri.com" }),
    );
  });

  it("los vencidos (410) se anotan para borrar y no cuentan como fallo", async () => {
    const m = make([target("a"), target("viejo")], (id) =>
      id === "viejo" ? 410 : 201,
    );
    await notifyOrderPush(m.deps, env, input);
    const outcomes = (m.deps.record as ReturnType<typeof vi.fn>).mock
      .calls[0]![1] as PushOutcome[];
    expect(outcomes.find((o) => o.id === "viejo")?.gone).toBe(true);
    expect(m.deps.logEvent).not.toHaveBeenCalled();
  });

  it("los fallos se registran una sola vez, sin endpoints ni claves", async () => {
    const m = make([target("a"), target("b"), target("c")], (id) =>
      id === "a" ? 201 : id === "b" ? 500 : 0,
    );
    await notifyOrderPush(m.deps, env, input);
    expect(m.deps.logEvent).toHaveBeenCalledTimes(1);
    const [, tenantId, action, detail] = (
      m.deps.logEvent as ReturnType<typeof vi.fn>
    ).mock.calls[0]!;
    expect(tenantId).toBe(T);
    expect(action).toBe("order_push_failed");
    expect(detail).toEqual({
      order_code: "PED-ABC12345",
      failed: 2,
      statuses: [500, 0],
    });
    expect(JSON.stringify(detail)).not.toContain("push.apple.com");
  });

  it("un nombre con emojis y comillas da un JSON válido y corto", async () => {
    const m = make([target("a")]);
    await notifyOrderPush(m.deps, env, {
      ...input,
      storeName: 'Café "Ñandú" 🥐🥐',
    });
    const text = JSON.stringify(m.payloads[0]);
    expect(JSON.parse(text).body).toBe('Café "Ñandú" 🥐🥐');
    expect(new TextEncoder().encode(text).length).toBeLessThan(4096);
  });

  it("un nombre larguísimo se recorta para no pasar de 4 KB", async () => {
    const m = make([target("a")]);
    await notifyOrderPush(m.deps, env, {
      ...input,
      storeName: "ñ".repeat(5000),
    });
    const text = JSON.stringify(m.payloads[0]);
    expect(new TextEncoder().encode(text).length).toBeLessThan(4096);
  });

  it("si algo lanza, no lanza hacia fuera", async () => {
    const m = make([target("a")]);
    (m.deps.listTargets as ReturnType<typeof vi.fn>).mockRejectedValueOnce(
      new Error("boom"),
    );
    await expect(notifyOrderPush(m.deps, env, input)).resolves.toBeUndefined();
  });
});
