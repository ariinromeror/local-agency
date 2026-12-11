/** Cloudflare Worker bindings for owner-api. */
export type OwnerApiEnv = {
  /** Secret: Supabase project URL. */
  SUPABASE_URL: string;
  /** Secret (server-only): never in a response, a log or the web app. */
  SUPABASE_SERVICE_ROLE_KEY: string;
  /** Comma-separated Origins of the owner panel (public, in `[vars]`). */
  OWNER_PANEL_ORIGINS: string;
  /** Secret: token de GitHub que solo puede lanzar el workflow `publish-store.yml` (nunca se ve en una respuesta). */
  GITHUB_PUBLISH_TOKEN?: string;
  /** `owner/repo` del workflow de publicación (público, en `[vars]`). */
  GITHUB_REPO?: string;
  /** Rama desde la que se lanza el workflow (público, en `[vars]`). Por defecto `main`. */
  GITHUB_PUBLISH_REF?: string;
  /** Clave pública VAPID para los avisos al celular (no es secreta; puede ir en `[vars]` o como secreto). Sin ella `/push/config` da 503. */
  VAPID_PUBLIC_KEY?: string;
  /** Max requests per IP per minute, per isolate (public, in `[vars]`). Default 120. */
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
  RATE_MAX?: string;
};
