import { timingSafeEqualString } from "@local-saas-engine/core/timing-safe";
import { assertEnv, type AgencyApiEnv } from "./env.js";
import { errorResponse } from "./http-errors.js";
import { advanceProvisioning } from "./provisioning.js";
import { safeErrorMessage, supabaseFetch } from "./supabase.js";

export type ClaimResult =
  | { result: "connected"; tenant_id: string; name: string }
  | { result: "invalid_code" }
  | { result: "chat_in_use" };

const START_RE = /^\/start(?:@([A-Za-z0-9_]+))?\s+([A-Za-z0-9_-]{24})$/;

const REPLIES = {
  invalid_code: "Este enlace ya no sirve. Pide uno nuevo a tu agencia.",
  chat_in_use:
    "Este chat ya recibe los pedidos de otra tienda. Usa otro chat o un grupo.",
} as const;

/**
 * The link code of a `/start <code>` message (or `/start@<bot> <code>`, which is what a group
 * receives). A command addressed to a different bot is not ours: `null`.
 */
export function parseStartCommand(
  text: string,
  botUsername: string,
): string | null {
  const match = START_RE.exec(text.trim());
  if (!match) return null;
  const [, addressedTo, code] = match;
  if (
    addressedTo !== undefined &&
    addressedTo.toLowerCase() !== botUsername.toLowerCase()
  ) {
    return null;
  }
  return code ?? null;
}

function parseClaimResult(raw: unknown): ClaimResult {
  if (raw && typeof raw === "object") {
    const r = raw as Record<string, unknown>;
    if (r.result === "invalid_code" || r.result === "chat_in_use") {
      return { result: r.result };
    }
    if (
      r.result === "connected" &&
      typeof r.tenant_id === "string" &&
      typeof r.name === "string"
    ) {
      return { result: "connected", tenant_id: r.tenant_id, name: r.name };
    }
  }
  throw new Error("claim_telegram_link returned an unexpected answer");
}

/** Redeems a link code for a chat (database function `claim_telegram_link`). */
export async function claimTelegramLink(
  env: AgencyApiEnv,
  code: string,
  chatId: string,
): Promise<ClaimResult> {
  const res = await supabaseFetch(env, "/rest/v1/rpc/claim_telegram_link", {
    method: "POST",
    body: JSON.stringify({ p_code: code, p_chat_id: chatId }),
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(
      `claim_telegram_link failed (${res.status}): ${detail.slice(0, 200)}`,
    );
  }
  return parseClaimResult(await res.json());
}

async function markChatConnected(
  env: AgencyApiEnv,
  tenantId: string,
): Promise<void> {
  await advanceProvisioning(env, tenantId, {
    step: "telegram_chat_id",
    status: "done",
    note: "conectado desde Telegram",
  });
}

/** The code and the chat of a `/start <code>` update, or null for anything else. */
function startRequest(
  update: unknown,
  botUsername: string,
): { code: string; chatId: number } | null {
  if (!update || typeof update !== "object") return null;
  const message = (update as { message?: unknown }).message;
  if (!message || typeof message !== "object") return null;
  const { text, chat } = message as { text?: unknown; chat?: unknown };
  if (typeof text !== "string") return null;
  const code = parseStartCommand(text, botUsername);
  if (code === null) return null;
  const chatId =
    chat && typeof chat === "object"
      ? (chat as { id?: unknown }).id
      : undefined;
  if (typeof chatId !== "number" || !Number.isSafeInteger(chatId)) return null;
  return { code, chatId };
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });

/**
 * POST /telegram/webhook: the one public route of agency-api (besides GET /health). Telegram
 * calls it with the secret it was given in `setWebhook`; the owner pressing «Iniciar» on the link
 * the CRM made arrives here as `/start <code>`. The answer travels inside the webhook reply
 * itself (`method: sendMessage`), so this Worker never needs the bot token.
 */
export async function handleTelegramWebhook(
  request: Request,
  env: AgencyApiEnv,
  deps: {
    claim?: typeof claimTelegramLink;
    markChatConnected?: (env: AgencyApiEnv, tenantId: string) => Promise<void>;
  } = {},
): Promise<Response> {
  const expected = env.TELEGRAM_WEBHOOK_SECRET ?? "";
  const given = request.headers.get("X-Telegram-Bot-Api-Secret-Token") ?? "";
  if (expected === "" || !timingSafeEqualString(given, expected)) {
    return json(401, { error: "unauthorized" });
  }

  try {
    assertEnv(env);

    let update: unknown;
    try {
      update = await request.json();
    } catch {
      return new Response(null, { status: 200 });
    }
    const botUsername = (env.TELEGRAM_BOT_USERNAME ?? "")
      .trim()
      .replace(/^@/, "");
    const start = startRequest(update, botUsername);
    if (start === null) return new Response(null, { status: 200 });

    const claimed = await (deps.claim ?? claimTelegramLink)(
      env,
      start.code,
      String(start.chatId),
    );
    const reply = (text: string) =>
      json(200, { method: "sendMessage", chat_id: start.chatId, text });

    if (claimed.result !== "connected") return reply(REPLIES[claimed.result]);

    try {
      await (deps.markChatConnected ?? markChatConnected)(
        env,
        claimed.tenant_id,
      );
    } catch (err) {
      // The chat is already connected; only the checklist tick failed. Do not scare the owner.
      console.error(
        "[agency-api] telegram_chat_id step not marked:",
        safeErrorMessage(err),
      );
    }
    return reply(`Listo. Aquí te llegarán los pedidos de ${claimed.name}.`);
  } catch (err) {
    const { status, body } = errorResponse(err);
    return json(status, body);
  }
}
