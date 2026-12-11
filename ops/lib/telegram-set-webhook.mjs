/**
 * Registra el webhook del bot de Telegram (`setWebhook`) y lee cómo quedó (`getWebhookInfo`).
 *
 * El token del bot viaja dentro de la dirección de Telegram, así que ningún error puede llevar esa
 * dirección ni el token ni el secreto: los fallos de red se resumen en una frase fija y las
 * entradas inválidas solo nombran la variable, nunca su valor.
 */

const TOKEN_RE = /^\d+:[A-Za-z0-9_-]{30,}$/;
const SECRET_RE = /^[A-Za-z0-9_-]{1,256}$/;
const WEBHOOK_URL_RE = /^https:\/\/[^/]+\/telegram\/webhook$/;

/**
 * @param {unknown} value
 * @param {RegExp} pattern
 * @param {string} variable
 */
function requireValid(value, pattern, variable) {
  if (typeof value !== "string" || !pattern.test(value)) {
    throw new Error(`Falta o no vale ${variable}`);
  }
}

/**
 * @param {typeof fetch} fetchImpl
 * @param {string} token
 * @param {string} method  setWebhook | getWebhookInfo
 * @param {Record<string, unknown>} body
 */
async function callTelegram(fetchImpl, token, method, body) {
  let res;
  try {
    res = await fetchImpl(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    // Sin detalle: el error original puede llevar la dirección con el token.
    throw new Error("No se pudo hablar con Telegram");
  }
  /** @type {{ ok?: unknown; description?: unknown; result?: unknown } | null} */
  let data = null;
  try {
    data = await res.json();
  } catch {
    // Sin JSON: más abajo se informa con el estado HTTP.
  }
  if (data?.ok !== true) {
    const why =
      typeof data?.description === "string"
        ? data.description
        : `HTTP ${res.status}`;
    throw new Error(`${method} falló: ${why}`);
  }
  return data.result;
}

/**
 * @param {{ token: string; secret: string; url: string }} input
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<{ url: string; pending_update_count: number; last_error_message: string | null; allowed_updates: string[] }>}
 */
export async function registerTelegramWebhook(
  { token, secret, url },
  fetchImpl = fetch,
) {
  requireValid(token, TOKEN_RE, "TELEGRAM_BOT_TOKEN");
  requireValid(secret, SECRET_RE, "TELEGRAM_WEBHOOK_SECRET");
  requireValid(url, WEBHOOK_URL_RE, "AGENCY_API_URL");

  await callTelegram(fetchImpl, token, "setWebhook", {
    url,
    secret_token: secret,
    allowed_updates: ["message"],
  });

  const info = /** @type {Record<string, unknown> | null} */ (
    await callTelegram(fetchImpl, token, "getWebhookInfo", {})
  );
  if (!info || typeof info !== "object") {
    throw new Error("getWebhookInfo falló: respuesta inesperada");
  }
  return {
    url: String(info.url ?? ""),
    pending_update_count: Number(info.pending_update_count ?? 0),
    last_error_message:
      typeof info.last_error_message === "string"
        ? info.last_error_message
        : null,
    allowed_updates: Array.isArray(info.allowed_updates)
      ? info.allowed_updates.map(String)
      : [],
  };
}
