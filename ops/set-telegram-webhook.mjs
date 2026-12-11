#!/usr/bin/env node
/**
 * Registra en Telegram el webhook de `agency-api` (POST /telegram/webhook): así, cuando el dueño
 * de una tienda abre el enlace del CRM y pulsa «Iniciar», Telegram avisa a `agency-api` y el chat
 * queda conectado. Se corre una vez (y de nuevo si cambia el secreto o la dirección del Worker).
 *
 * Lee del entorno (el token y el secreto nunca se imprimen):
 *   TELEGRAM_BOT_TOKEN        token del bot @mi_bot_de_avisos
 *   TELEGRAM_WEBHOOK_SECRET   el mismo valor que el secreto TELEGRAM_WEBHOOK_SECRET de agency-api
 *   AGENCY_API_URL            https://agency-api.<cuenta>.workers.dev (público)
 *
 * Uso:
 *   AGENCY_API_URL=https://agency-api.example.workers.dev \
 *     node --env-file=.env.local ops/set-telegram-webhook.mjs
 *
 * Imprime la web registrada, los avisos pendientes, el último error de Telegram y los tipos de
 * mensaje permitidos. Sale con código 1 y un mensaje si algo falla.
 */
import { registerTelegramWebhook } from "./lib/telegram-set-webhook.mjs";

const base = (process.env.AGENCY_API_URL ?? "").trim().replace(/\/+$/, "");

try {
  const summary = await registerTelegramWebhook({
    token: (process.env.TELEGRAM_BOT_TOKEN ?? "").trim(),
    secret: (process.env.TELEGRAM_WEBHOOK_SECRET ?? "").trim(),
    url: `${base}/telegram/webhook`,
  });
  console.log(JSON.stringify(summary, null, 2));
} catch (err) {
  console.error(err instanceof Error ? err.message : "Error desconocido");
  process.exit(1);
}
