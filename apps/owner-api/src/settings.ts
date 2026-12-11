import type { OwnerContext } from "./auth.js";
import type { OwnerApiEnv } from "./env.js";
import { ApiError } from "./http.js";
import { ownPath, removePhotos } from "./photos.js";
import { supabaseFetch } from "./supabase.js";

/**
 * Datos de la tienda que el dueño edita en «Ajustes». Las claves son las de la hoja Config
 * (`mapStore` de la tienda las lee tal cual), guardadas en `tenants.store_settings`.
 */
export type StoreSettings = {
  /**
   * Solo lectura: sale de `tenants.name` (se edita desde el CRM). Nunca se guarda en
   * `store_settings`; lo que llegue en PUT /settings se ignora.
   */
  nombre_negocio: string;
  mensaje_bienvenida: string;
  horarios: string;
  direccion: string;
  whatsapp: string;
  /** «Cómo pagar»: misma clave que la hoja Config (`texto_pago`); la tienda ya la muestra. */
  texto_pago: string;
  /** Foto de portada propia (URL del bucket del negocio). Vacío = la tienda usa la de muestra. */
  portada_url: string;
};

const LIMITS: Record<
  Exclude<keyof StoreSettings, "nombre_negocio">,
  { max: number; field: string }
> = {
  mensaje_bienvenida: { max: 200, field: "tagline" },
  horarios: { max: 500, field: "hours" },
  direccion: { max: 200, field: "address" },
  whatsapp: { max: 15, field: "whatsapp" },
  texto_pago: { max: 200, field: "payment" },
  portada_url: { max: 500, field: "cover" },
};

function invalid(field: string): ApiError {
  return new ApiError("invalid_settings", 400, field);
}

/** Valida el cuerpo de PUT /settings. Claves de más (tenant_id…) se descartan. */
export function parseSettingsInput(raw: unknown): StoreSettings {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ApiError("invalid_body", 400);
  }
  const body = raw as Record<string, unknown>;
  const out: StoreSettings = {
    nombre_negocio: "",
    mensaje_bienvenida: "",
    horarios: "",
    direccion: "",
    whatsapp: "",
    texto_pago: "",
    portada_url: "",
  };
  for (const key of Object.keys(out) as (keyof StoreSettings)[]) {
    if (key === "nombre_negocio") continue;
    const value = body[key] ?? "";
    if (typeof value !== "string") throw new ApiError("invalid_body", 400);
    out[key] =
      key === "whatsapp" ? value.replace(/[\s+()-]/g, "") : value.trim();
  }
  if (out.whatsapp !== "" && !/^\d{8,15}$/.test(out.whatsapp)) {
    throw invalid("whatsapp");
  }
  for (const [key, { max, field }] of Object.entries(LIMITS)) {
    if (out[key as keyof StoreSettings].length > max) throw invalid(field);
  }
  return out;
}

async function rows(res: Response, what: string): Promise<unknown[]> {
  if (!res.ok) {
    console.error("[owner-api]", `${what}_status_${res.status}`);
    throw new ApiError("service_unavailable", 503);
  }
  const body: unknown = await res.json().catch(() => null);
  if (!Array.isArray(body)) throw new ApiError("service_unavailable", 503);
  return body;
}

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}

/** Los ajustes guardados; el nombre es siempre el del negocio (`tenants.name`). */
export async function getSettings(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  fetchImpl: typeof fetch,
): Promise<StoreSettings> {
  const found = await rows(
    await supabaseFetch(
      fetchImpl,
      env,
      `/rest/v1/tenants?id=eq.${ctx.tenantId}&select=store_settings`,
    ),
    "settings_get",
  );
  const stored = (found[0] as { store_settings?: unknown } | undefined)
    ?.store_settings;
  const s =
    stored !== null && typeof stored === "object"
      ? (stored as Record<string, unknown>)
      : {};
  return {
    nombre_negocio: ctx.tenantName,
    mensaje_bienvenida: str(s["mensaje_bienvenida"]),
    horarios: str(s["horarios"]),
    direccion: str(s["direccion"]),
    whatsapp: str(s["whatsapp"]),
    texto_pago: str(s["texto_pago"]),
    portada_url: str(s["portada_url"]),
  };
}

/** Foto de portada que ya está guardada (vacío si no hay). */
async function storedCover(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  fetchImpl: typeof fetch,
): Promise<string> {
  const found = await rows(
    await supabaseFetch(
      fetchImpl,
      env,
      `/rest/v1/tenants?id=eq.${ctx.tenantId}&select=store_settings`,
    ),
    "settings_cover",
  );
  const stored = (found[0] as { store_settings?: unknown } | undefined)
    ?.store_settings;
  return stored !== null && typeof stored === "object"
    ? str((stored as Record<string, unknown>)["portada_url"])
    : "";
}

/** ¿Algún producto usa esta foto como imagen? Si sí, no se borra del bucket. */
async function usedByProduct(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  url: string,
  fetchImpl: typeof fetch,
): Promise<boolean> {
  const found = await rows(
    await supabaseFetch(
      fetchImpl,
      env,
      `/rest/v1/catalog_items?tenant_id=eq.${ctx.tenantId}&image_url=eq.${encodeURIComponent(url)}&select=id&limit=1`,
    ),
    "settings_cover_use",
  );
  return found.length > 0;
}

export async function saveSettings(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  input: StoreSettings,
  fetchImpl: typeof fetch,
): Promise<StoreSettings> {
  if (ctx.readOnly) throw new ApiError("tenant_read_only", 403);
  // La portada debe ser una foto del bucket de ESTE negocio (nunca de otro ni de otra web).
  if (
    input.portada_url !== "" &&
    ownPath(env, ctx, input.portada_url) === null
  ) {
    throw invalid("cover");
  }
  // El nombre no se guarda aquí: la única fuente es tenants.name.
  const { nombre_negocio: _ignored, ...stored } = input;
  const oldCover = await storedCover(env, ctx, fetchImpl);
  await rows(
    await supabaseFetch(
      fetchImpl,
      env,
      `/rest/v1/tenants?id=eq.${ctx.tenantId}&select=id`,
      {
        method: "PATCH",
        body: JSON.stringify({ store_settings: stored }),
        headers: { prefer: "return=representation" },
      },
    ),
    "settings_save",
  );
  if (oldCover !== "" && oldCover !== input.portada_url) {
    // Ya está guardado: si esta limpieza falla, la clienta no ve error (la foto vieja se queda).
    const used = await usedByProduct(env, ctx, oldCover, fetchImpl).catch(
      () => true,
    );
    if (!used) await removePhotos(env, ctx, [oldCover], fetchImpl);
  }
  return { ...input, nombre_negocio: ctx.tenantName };
}
