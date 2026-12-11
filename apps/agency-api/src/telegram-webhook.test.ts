import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgencyApiEnv } from "./env.js";
import { fakeEnv } from "./fake-supabase.js";
import {
  claimTelegramLink,
  handleTelegramWebhook,
  parseStartCommand,
  type ClaimResult,
} from "./telegram-webhook.js";

const SECRET = "w".repeat(32);
const BOT = "mi_bot_de_avisos";
const CODE = "c".repeat(24);
const TENANT = "11111111-1111-4111-8111-111111111111";
const env: AgencyApiEnv = {
  ...fakeEnv,
  TELEGRAM_WEBHOOK_SECRET: SECRET,
  TELEGRAM_BOT_USERNAME: BOT,
};

const LISTO = "Listo. Aquí te llegarán los pedidos de Horno del Barrio.";
const ENLACE_NO_SIRVE = "Este enlace ya no sirve. Pide uno nuevo a tu agencia.";
const CHAT_OCUPADO =
  "Este chat ya recibe los pedidos de otra tienda. Usa otro chat o un grupo.";

const CONNECTED: ClaimResult = {
  result: "connected",
  tenant_id: TENANT,
  name: "Horno del Barrio",
};

function webhook(
  body: unknown,
  headers: Record<string, string> = {
    "x-telegram-bot-api-secret-token": SECRET,
  },
) {
  return new Request("https://api.example/telegram/webhook", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const message = (text: string, chatId = 12345) => ({
  update_id: 1,
  message: { message_id: 7, chat: { id: chatId, type: "private" }, text },
});

/** Injected stand-ins for the database calls, typed like the real ones. */
function deps(answer: ClaimResult | Error = CONNECTED) {
  const claim = vi.fn(
    async (
      _env: AgencyApiEnv,
      _code: string,
      _chatId: string,
    ): Promise<ClaimResult> => {
      if (answer instanceof Error) throw answer;
      return answer;
    },
  );
  const markChatConnected = vi.fn(
    async (_env: AgencyApiEnv, _tenantId: string): Promise<void> => {},
  );
  return { claim, markChatConnected };
}

beforeEach(() => {
  // Nothing in these tests may reach the network unless a test installs its own fetch.
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("unexpected network call");
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("parseStartCommand", () => {
  it.each([
    ["/start " + CODE],
    ["/start@mi_bot_de_avisos " + CODE],
    ["/start@Mi_Bot_De_Avisos " + CODE],
    ["   /start " + CODE + "  "],
    ["/start   " + CODE],
  ])("accepts %j and returns the code", (text) => {
    expect(parseStartCommand(text, BOT)).toBe(CODE);
  });

  it.each([
    ["/start"],
    ["/start corto"],
    ["hola"],
    ["/start@otro_bot " + CODE],
    ["/start " + "c".repeat(25)],
    ["/start " + "c".repeat(23)],
    ["/start " + CODE + " algo más"],
    ["/starting " + CODE],
  ])("rejects %j", (text) => {
    expect(parseStartCommand(text, BOT)).toBeNull();
  });

  it("never accepts a bot suffix when it does not know its own username", () => {
    expect(parseStartCommand("/start@mi_bot_de_avisos " + CODE, "")).toBeNull();
  });
});

describe("handleTelegramWebhook: the secret comes first", () => {
  it.each([
    ["has no secret header", {}],
    ["has another secret", { "x-telegram-bot-api-secret-token": "otro" }],
    ["has an empty secret", { "x-telegram-bot-api-secret-token": "" }],
  ])(
    "answers 401 to a request that %s and never touches the database",
    async (_label, headers) => {
      const d = deps();
      const res = await handleTelegramWebhook(
        webhook(message("/start " + CODE), headers),
        env,
        d,
      );
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "unauthorized" });
      expect(d.claim).not.toHaveBeenCalled();
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it("answers 401 when the Worker has no secret configured, even if the header is empty", async () => {
    const d = deps();
    const { TELEGRAM_WEBHOOK_SECRET: _unset, ...withoutSecret } = env;
    const res = await handleTelegramWebhook(
      webhook(message("/start " + CODE), {
        "x-telegram-bot-api-secret-token": "",
      }),
      withoutSecret as AgencyApiEnv,
      d,
    );
    expect(res.status).toBe(401);
    expect(d.claim).not.toHaveBeenCalled();
  });

  it("checks the secret before the configuration: a wrong secret is 401 even with a broken database setting", async () => {
    const res = await handleTelegramWebhook(
      webhook(message("/start " + CODE), {
        "x-telegram-bot-api-secret-token": "otro",
      }),
      { ...env, SUPABASE_URL: "" },
      deps(),
    );
    expect(res.status).toBe(401);
  });

  it("a broken database setting with the right secret is a 500 config error (Telegram retries)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await handleTelegramWebhook(
      webhook(message("/start " + CODE)),
      { ...env, SUPABASE_URL: "" },
      deps(),
    );
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "config_supabase_url" });
  });
});

describe("handleTelegramWebhook: messages it ignores", () => {
  it.each([
    ["a body that is not JSON", "{esto no es json"],
    ["an update without a message", { update_id: 1 }],
    [
      "a message without text",
      { update_id: 1, message: { chat: { id: 1 }, photo: [] } },
    ],
    ["a text that is not a /start command", message("hola")],
    ["/start without a code", message("/start")],
    ["a /start addressed to another bot", message("/start@otro_bot " + CODE)],
    [
      "a chat id that is not a number",
      {
        update_id: 1,
        message: { chat: { id: "abc" }, text: "/start " + CODE },
      },
    ],
  ])("answers 200 with an empty body to %s", async (_label, body) => {
    const d = deps();
    const res = await handleTelegramWebhook(webhook(body), env, d);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("");
    expect(d.claim).not.toHaveBeenCalled();
  });
});

describe("handleTelegramWebhook: /start <code>", () => {
  it("connects the chat, answers inside the same reply and marks the checklist", async () => {
    const d = deps();
    const res = await handleTelegramWebhook(
      webhook(message("/start " + CODE, 12345)),
      env,
      d,
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({
      method: "sendMessage",
      chat_id: 12345,
      text: LISTO,
    });
    expect(d.claim).toHaveBeenCalledWith(env, CODE, "12345");
    expect(d.markChatConnected).toHaveBeenCalledWith(env, TENANT);
  });

  it("works from a group: /start@bot with a negative chat id answers that same chat", async () => {
    const d = deps();
    const res = await handleTelegramWebhook(
      webhook(message("/start@mi_bot_de_avisos " + CODE, -1001234567890)),
      env,
      d,
    );
    expect(await res.json()).toEqual({
      method: "sendMessage",
      chat_id: -1001234567890,
      text: LISTO,
    });
    expect(d.claim).toHaveBeenCalledWith(env, CODE, "-1001234567890");
  });

  it.each([
    [
      "a code that is used, expired or invented",
      { result: "invalid_code" },
      ENLACE_NO_SIRVE,
    ],
    [
      "a chat that already belongs to another store",
      { result: "chat_in_use" },
      CHAT_OCUPADO,
    ],
  ] as [string, ClaimResult, string][])(
    "answers its own message for %s and leaves the checklist alone",
    async (_label, answer, text) => {
      const d = deps(answer);
      const res = await handleTelegramWebhook(
        webhook(message("/start " + CODE, 777)),
        env,
        d,
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        method: "sendMessage",
        chat_id: 777,
        text,
      });
      expect(d.markChatConnected).not.toHaveBeenCalled();
    },
  );

  it("a failing database call answers 500 request_failed so Telegram retries, and logs the detail", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const d = deps(new Error("claim_telegram_link failed (500): db exploded"));
    const res = await handleTelegramWebhook(
      webhook(message("/start " + CODE)),
      env,
      d,
    );
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "request_failed" });
    expect(
      log.mock.calls.map((c) => c.map(String).join(" ")).join("\n"),
    ).toContain("db exploded");
    expect(d.markChatConnected).not.toHaveBeenCalled();
  });

  it("a failing checklist update does not stop the owner from seeing the confirmation", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const d = deps();
    d.markChatConnected.mockRejectedValue(new Error("boom"));
    const res = await handleTelegramWebhook(
      webhook(message("/start " + CODE)),
      env,
      d,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      method: "sendMessage",
      chat_id: 12345,
      text: LISTO,
    });
  });

  it("by default it marks the checklist step telegram_chat_id as done", async () => {
    const merges: {
      p_tenant_id: string;
      p_patch: { provisioning: { steps: { id: string; status: string }[] } };
    }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const u = new URL(String(url));
        if (u.pathname === "/rest/v1/rpc/tenant_branding_merge") {
          merges.push(JSON.parse(String(init?.body)));
          return Response.json({});
        }
        if (u.pathname === "/rest/v1/tenants") {
          return Response.json([
            { id: TENANT, branding: {}, tenant_integrations: [] },
          ]);
        }
        return new Response("unexpected call", { status: 500 });
      }),
    );
    const res = await handleTelegramWebhook(
      webhook(message("/start " + CODE)),
      env,
      { claim: async () => CONNECTED },
    );
    expect(res.status).toBe(200);
    expect(merges[0]?.p_tenant_id).toBe(TENANT);
    const steps = merges[0]!.p_patch.provisioning.steps;
    expect(steps.find((s) => s.id === "telegram_chat_id")?.status).toBe("done");
  });
});

describe("claimTelegramLink", () => {
  function stubRpc(status: number, body: unknown) {
    const fetchMock = vi.fn(
      async (_url: string | URL | Request, _init?: RequestInit) =>
        Response.json(body, { status }),
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  }

  it("calls the database function with the code and the chat and returns its answer", async () => {
    const fetchMock = stubRpc(200, CONNECTED);
    const out = await claimTelegramLink(env, CODE, "12345");
    expect(out).toEqual(CONNECTED);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toBe(
      "https://x.supabase.co/rest/v1/rpc/claim_telegram_link",
    );
    expect(init?.method).toBe("POST");
    expect(JSON.parse(String(init?.body))).toEqual({
      p_code: CODE,
      p_chat_id: "12345",
    });
  });

  it.each([[{ result: "invalid_code" }], [{ result: "chat_in_use" }]])(
    "returns %j as is",
    async (answer) => {
      stubRpc(200, answer);
      expect(await claimTelegramLink(env, CODE, "12345")).toEqual(answer);
    },
  );

  it("throws when the database answers an error", async () => {
    stubRpc(500, { message: "db exploded" });
    await expect(claimTelegramLink(env, CODE, "12345")).rejects.toThrow(
      "claim_telegram_link failed (500)",
    );
  });

  it.each([[{ result: "something_else" }], [{ result: "connected" }], [null]])(
    "throws on an answer it does not know: %j",
    async (answer) => {
      stubRpc(200, answer);
      await expect(claimTelegramLink(env, CODE, "12345")).rejects.toThrow();
    },
  );
});
