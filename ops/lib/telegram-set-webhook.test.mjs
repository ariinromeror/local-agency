import { describe, expect, it, vi } from "vitest";
import { registerTelegramWebhook } from "./telegram-set-webhook.mjs";

// Valores de relleno armados en tiempo de ejecución: ningún literal con forma de token real.
const TOKEN = ["123456789", "x".repeat(35)].join(":");
const SECRET = "s".repeat(40);
const URL = "https://agency-api.example.workers.dev/telegram/webhook";
const ARGS = { token: TOKEN, secret: SECRET, url: URL };

const INFO = {
  url: URL,
  has_custom_certificate: false,
  pending_update_count: 2,
  max_connections: 40,
  ip_address: "203.0.113.7",
  allowed_updates: ["message"],
};

/** Telegram falso: contesta setWebhook y getWebhookInfo y apunta cada llamada. */
function fakeTelegram({ set, info = { ok: true, result: INFO } } = {}) {
  const calls = [];
  const fetchImpl = vi.fn(async (address, init) => {
    const where = String(address);
    calls.push({ address: where, init });
    if (where.endsWith("/setWebhook")) {
      return Response.json(set ?? { ok: true, result: true });
    }
    if (where.endsWith("/getWebhookInfo")) return Response.json(info);
    return new Response("inesperado", { status: 500 });
  });
  return { fetchImpl, calls };
}

describe("registerTelegramWebhook", () => {
  it("manda setWebhook con la web, el secreto y solo los mensajes", async () => {
    const { fetchImpl, calls } = fakeTelegram();
    await registerTelegramWebhook(ARGS, fetchImpl);
    const set = calls[0];
    expect(set.address).toBe(`https://api.telegram.org/bot${TOKEN}/setWebhook`);
    expect(set.init.method).toBe("POST");
    expect(new Headers(set.init.headers).get("content-type")).toBe(
      "application/json",
    );
    expect(JSON.parse(set.init.body)).toEqual({
      url: URL,
      secret_token: SECRET,
      allowed_updates: ["message"],
    });
  });

  it("después lee getWebhookInfo y devuelve solo los cuatro datos útiles", async () => {
    const { fetchImpl, calls } = fakeTelegram();
    const summary = await registerTelegramWebhook(ARGS, fetchImpl);
    expect(calls.map((c) => c.address)).toEqual([
      `https://api.telegram.org/bot${TOKEN}/setWebhook`,
      `https://api.telegram.org/bot${TOKEN}/getWebhookInfo`,
    ]);
    expect(summary).toEqual({
      url: URL,
      pending_update_count: 2,
      last_error_message: null,
      allowed_updates: ["message"],
    });
  });

  it("enseña el último error de Telegram cuando lo hay", async () => {
    const { fetchImpl } = fakeTelegram({
      info: {
        ok: true,
        result: {
          ...INFO,
          last_error_date: 1762650000,
          last_error_message:
            "Wrong response from the webhook: 401 Unauthorized",
        },
      },
    });
    const summary = await registerTelegramWebhook(ARGS, fetchImpl);
    expect(summary.last_error_message).toBe(
      "Wrong response from the webhook: 401 Unauthorized",
    );
  });

  it("si Telegram no manda allowed_updates, devuelve una lista vacía", async () => {
    const { allowed_updates: _omit, ...withoutAllowed } = INFO;
    const { fetchImpl } = fakeTelegram({
      info: { ok: true, result: withoutAllowed },
    });
    const summary = await registerTelegramWebhook(ARGS, fetchImpl);
    expect(summary.allowed_updates).toEqual([]);
  });

  it("ni el resumen ni sus claves dejan salir el token ni el secreto", async () => {
    const { fetchImpl } = fakeTelegram();
    const summary = await registerTelegramWebhook(ARGS, fetchImpl);
    const printed = JSON.stringify(summary);
    expect(printed).not.toContain(TOKEN);
    expect(printed).not.toContain(SECRET);
    expect(Object.keys(summary).sort()).toEqual([
      "allowed_updates",
      "last_error_message",
      "pending_update_count",
      "url",
    ]);
  });
});

describe("registerTelegramWebhook: entradas que no valen", () => {
  it.each([
    [
      "un token con forma rara",
      { token: "no-es-un-token" },
      "TELEGRAM_BOT_TOKEN",
    ],
    [
      "un token demasiado corto",
      { token: "123456789:abc" },
      "TELEGRAM_BOT_TOKEN",
    ],
    ["un token vacío", { token: "" }, "TELEGRAM_BOT_TOKEN"],
    [
      "un secreto con espacios",
      { secret: "tiene espacios" },
      "TELEGRAM_WEBHOOK_SECRET",
    ],
    ["un secreto vacío", { secret: "" }, "TELEGRAM_WEBHOOK_SECRET"],
    [
      "un secreto con salto de línea",
      { secret: `${SECRET}\r` },
      "TELEGRAM_WEBHOOK_SECRET",
    ],
    [
      "un secreto de 257 caracteres",
      { secret: "s".repeat(257) },
      "TELEGRAM_WEBHOOK_SECRET",
    ],
    [
      "una dirección http",
      { url: "http://agency-api.example.dev/telegram/webhook" },
      "AGENCY_API_URL",
    ],
    [
      "una dirección con otra ruta",
      { url: "https://agency-api.example.dev/otra" },
      "AGENCY_API_URL",
    ],
    ["una dirección con barra final", { url: `${URL}/` }, "AGENCY_API_URL"],
    ["una dirección vacía", { url: "" }, "AGENCY_API_URL"],
  ])(
    "con %s falla nombrando %s, sin enseñar el valor y sin llamar a Telegram",
    async (_label, override, variable) => {
      const { fetchImpl } = fakeTelegram();
      const input = { ...ARGS, ...override };
      const err = await registerTelegramWebhook(input, fetchImpl).catch(
        (e) => e,
      );
      expect(err).toBeInstanceOf(Error);
      expect(err.message).toBe(`Falta o no vale ${variable}`);
      for (const value of Object.values(input)) {
        if (value !== "") expect(err.message).not.toContain(value);
      }
      expect(fetchImpl).not.toHaveBeenCalled();
    },
  );
});

describe("registerTelegramWebhook: cuando Telegram o la red fallan", () => {
  it("ok: false en setWebhook falla con la descripción de Telegram", async () => {
    const { fetchImpl } = fakeTelegram({
      set: { ok: false, error_code: 401, description: "Unauthorized" },
    });
    await expect(registerTelegramWebhook(ARGS, fetchImpl)).rejects.toThrow(
      "setWebhook falló: Unauthorized",
    );
  });

  it("una respuesta que no es JSON también falla, con el estado HTTP", async () => {
    const fetchImpl = vi.fn(
      async () => new Response("<html>", { status: 502 }),
    );
    await expect(registerTelegramWebhook(ARGS, fetchImpl)).rejects.toThrow(
      "setWebhook falló: HTTP 502",
    );
  });

  it("ok: false en getWebhookInfo falla con su descripción", async () => {
    const { fetchImpl } = fakeTelegram({
      info: { ok: false, description: "Bad Gateway" },
    });
    await expect(registerTelegramWebhook(ARGS, fetchImpl)).rejects.toThrow(
      "getWebhookInfo falló: Bad Gateway",
    );
  });

  it("un fallo de red no enseña el token (la dirección de Telegram lo lleva)", async () => {
    const fetchImpl = vi.fn(async (address) => {
      throw new TypeError("fetch failed", {
        cause: new Error(`connect ECONNREFUSED ${String(address)}`),
      });
    });
    const err = await registerTelegramWebhook(ARGS, fetchImpl).catch((e) => e);
    expect(err.message).toBe("No se pudo hablar con Telegram");
    expect(String(err.stack)).not.toContain(TOKEN);
    expect(JSON.stringify(err, Object.getOwnPropertyNames(err))).not.toContain(
      TOKEN,
    );
  });

  it("un fallo de red al leer getWebhookInfo tampoco enseña el token", async () => {
    let n = 0;
    const fetchImpl = vi.fn(async (address) => {
      n += 1;
      if (n === 1) return Response.json({ ok: true, result: true });
      throw new TypeError(`fetch failed for ${String(address)}`);
    });
    const err = await registerTelegramWebhook(ARGS, fetchImpl).catch((e) => e);
    expect(err.message).toBe("No se pudo hablar con Telegram");
    expect(err.message).not.toContain(TOKEN);
  });
});
