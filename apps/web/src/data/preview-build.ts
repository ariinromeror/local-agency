/**
 * Build de «vista previa» (tienda de ejemplo que el CRM muestra en un marco). Solo con
 * STORE_PREVIEW=1, que pone `pnpm build:preview`; el workflow de publicar nunca lo pone.
 */
export function isPreviewBuild(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.STORE_PREVIEW === "1";
}

/**
 * Lo que la vista previa NO puede usar aunque la máquina lo tenga (en el entorno o en un
 * `.env.local`): la dirección de pedidos, el catálogo en vivo, la analítica, Turnstile, la
 * dirección pública y el WhatsApp. Vacíos, la vista previa no habla con ningún servicio real.
 * El canal queda fijo para que el pedido de ejemplo se pinte.
 */
export const PREVIEW_PUBLIC_ENV: Readonly<Record<string, string>> = {
  PUBLIC_ORDER_SUBMIT_URL: "",
  PUBLIC_CATALOG_URL: "",
  PUBLIC_ANALYTICS_URL: "",
  PUBLIC_TURNSTILE_SITE_KEY: "",
  PUBLIC_SITE_URL: "",
  PUBLIC_BUSINESS_WA_NUMBER: "",
  PUBLIC_ORDER_CHANNEL: "telegram_ops",
};

/**
 * En el build de vista previa, pisa esas variables en `env` (process.env). Vite da prioridad a
 * process.env sobre los archivos `.env*`, incluso a un valor vacío, así que esto gana también a
 * `apps/web/.env.local`. Devuelve si lo hizo.
 */
export function applyPreviewEnv(
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (!isPreviewBuild(env)) return false;
  Object.assign(env, PREVIEW_PUBLIC_ENV);
  return true;
}
