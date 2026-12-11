import type { AgencyApiEnv } from "./env.js";
import { ApiError, notFound } from "./http-errors.js";
import { advanceProvisioning, type ProvisioningView } from "./provisioning.js";
import { supabaseFetch } from "./supabase.js";

export type TelegramLinks = { personal: string; group: string };

/** Telegram bot usernames: letters, digits and `_`, 5 to 32 characters. */
const BOT_USERNAME_RE = /^[A-Za-z0-9_]{5,32}$/;
const FOREIGN_KEY_VIOLATION = "23503";

/** 18 random bytes as base64url: exactly 24 URL-safe characters (144 bits; not guessable). */
export function newLinkCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

export function telegramLinks(bot: string, code: string): TelegramLinks {
  return {
    personal: `https://t.me/${bot}?start=${code}`,
    group: `https://t.me/${bot}?startgroup=${code}`,
  };
}

function botUsername(env: AgencyApiEnv): string {
  const bot = (env.TELEGRAM_BOT_USERNAME ?? "").trim().replace(/^@/, "");
  if (!BOT_USERNAME_RE.test(bot)) {
    throw new ApiError("config_telegram_bot_username", 500);
  }
  return bot;
}

function postgrestCode(detail: string): unknown {
  try {
    return (JSON.parse(detail) as { code?: unknown }).code;
  } catch {
    return undefined;
  }
}

/**
 * Makes a fresh one-use link code for the business and marks the checklist step. The previous
 * unused codes are deleted first: if they stayed valid, opening an old message after "Cambiar
 * chat" would move the order alerts to another chat.
 */
export async function startTelegramLink(
  env: AgencyApiEnv,
  tenantId: string,
  deps: { newCode?: () => string } = {},
): Promise<{
  links: TelegramLinks;
  expires_at: string;
  provisioning: ProvisioningView;
}> {
  const bot = botUsername(env);
  const code = (deps.newCode ?? newLinkCode)();

  const cleared = await supabaseFetch(
    env,
    `/rest/v1/telegram_link_codes?tenant_id=eq.${encodeURIComponent(tenantId)}&used_at=is.null`,
    { method: "DELETE" },
  );
  if (!cleared.ok) {
    throw new Error(`telegram_link_codes delete failed (${cleared.status})`);
  }

  const inserted = await supabaseFetch(env, "/rest/v1/telegram_link_codes", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ code, tenant_id: tenantId }),
  });
  if (!inserted.ok) {
    const detail = await inserted.text();
    if (postgrestCode(detail) === FOREIGN_KEY_VIOLATION) {
      throw notFound("tenant_not_found");
    }
    throw new Error(
      `telegram_link_codes insert failed (${inserted.status}): ${detail.slice(0, 200)}`,
    );
  }
  const rows = (await inserted.json()) as { expires_at?: unknown }[];
  const expiresAt = rows[0]?.expires_at;
  if (typeof expiresAt !== "string") {
    throw new Error("telegram_link_codes insert returned no expires_at");
  }

  const provisioning = await advanceProvisioning(env, tenantId, {
    step: "telegram_link",
    status: "done",
    note: "enlace generado",
  });
  return {
    links: telegramLinks(bot, code),
    expires_at: expiresAt,
    provisioning,
  };
}
