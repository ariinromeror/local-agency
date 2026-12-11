import { ApiError } from "./http-errors.js";

/** Cloudflare Worker bindings for agency-api (server-only). */
export interface AgencyApiEnv {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  /** Comma-separated Origins, e.g. https://crm-agencia.pages.dev */
  AGENCY_DASHBOARD_ORIGINS: string;
  /**
   * Auth mode:
   * - service-token (default when CF_ACCESS_CLIENT_* set): require Access Service Token headers
   * - origin-only: local wrangler; require Origin in AGENCY_DASHBOARD_ORIGINS (no missing Origin)
   */
  AGENCY_API_AUTH_MODE?: string;
  /** Same Service Token id the Pages Function sends (server-only). */
  CF_ACCESS_CLIENT_ID?: string;
  CF_ACCESS_CLIENT_SECRET?: string;
  /**
   * auth.users.id used as payments.recorded_by (agency operator).
   * Required for POST /tenants/:id/payments.
   */
  AGENCY_OPERATOR_USER_ID?: string;
  /** Bot username without @ (public, in `[vars]`) — link codes t.me/<user>?start=<code> */
  TELEGRAM_BOT_USERNAME?: string;
  /** Secret Telegram sends back in X-Telegram-Bot-Api-Secret-Token on every webhook call. */
  TELEGRAM_WEBHOOK_SECRET?: string;
  /** Where the owner signs in (public, in `[vars]`): the CRM tells the client this address. */
  OWNER_PANEL_URL?: string;
  /** Límites del plan de Supabase en MB (públicos, en `[vars]`): el CRM avisa al llegar al 80 %. */
  SUPABASE_PLAN_DB_MB?: string;
  SUPABASE_PLAN_STORAGE_MB?: string;
  /** Fine-grained GitHub token with Actions read/write on GITHUB_REPO. */
  GITHUB_PUBLISH_TOKEN?: string;
  /** owner/repo that holds .github/workflows/publish-store.yml */
  GITHUB_REPO?: string;
  /** Git ref the publish workflow runs on (default "main"). */
  /** Bucket R2 `mimbri-media` (binding): borrar y medir fotos. Opcional hasta el paso 37. */
  MEDIA?: R2Bucket;
  /** Dirección pública de las fotos (en `[vars]`), p. ej. https://media.mimbri.com */
  MEDIA_PUBLIC_BASE?: string;
  /** Límite de R2 en MB (en `[vars]`). */
  MEDIA_PLAN_MB?: string;
  /** Secretos de la llave S3 de R2 (solo para firmar subidas). */
  R2_ACCOUNT_ID?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  GITHUB_PUBLISH_REF?: string;
}

export function parseAllowedOrigins(raw: string | undefined): string[] {
  if (!raw || raw.trim() === "") return [];
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function assertEnv(env: AgencyApiEnv): void {
  if (!env.SUPABASE_URL || !env.SUPABASE_URL.startsWith("https://")) {
    throw new ApiError("config_supabase_url", 500);
  }
  if (
    !env.SUPABASE_SERVICE_ROLE_KEY ||
    env.SUPABASE_SERVICE_ROLE_KEY.length < 20
  ) {
    throw new ApiError("config_service_role_key", 500);
  }
}

export function assertOperatorUserId(env: AgencyApiEnv): string {
  const id = env.AGENCY_OPERATOR_USER_ID?.trim() ?? "";
  if (!UUID_RE.test(id)) {
    throw new ApiError("config_operator_user_id", 500);
  }
  return id;
}

export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}
