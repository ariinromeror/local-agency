import type { OwnerContext } from "./auth.js";
import type { OwnerApiEnv } from "./env.js";
import { ApiError, safeErrorMessage } from "./http.js";
import { fetchStoreUrl, projectFromSiteUrl } from "./site.js";
import { supabaseFetch } from "./supabase.js";

const WORKFLOW_FILE = "publish-store.yml";
/** Mismas reglas que agency-api (`REPO_RE`): el workflow las vuelve a comprobar. */
const REPO_RE = /^[\w.-]+\/[\w.-]+$/;
/** Igual que `DEFAULT_THEME_ID` de agency-api: tema de una tienda que no guardó ninguno. */
const DEFAULT_THEME_ID = "apple-light";
/**
 * Cuánto cuenta una publicación como «en curso». El workflow no avisa cuando termina, así que
 * es una ventana fija: un build normal tarda 2 o 3 minutos. Pasada la ventana se puede volver
 * a publicar (GitHub además pone en cola las del mismo proyecto, no las cancela).
 */
export const IN_PROGRESS_MS = 3 * 60_000;

export type PublishResult = { status: "started" };

const LOOK_ID_RE = /^[a-z0-9-]{2,40}$/;

function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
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

async function setStarted(
  fetchImpl: typeof fetch,
  env: OwnerApiEnv,
  tenantId: string,
  value: string | null,
  onlyIfFree?: string,
): Promise<unknown[]> {
  const filter = onlyIfFree
    ? `&or=${encodeURIComponent(`(publish_started_at.is.null,publish_started_at.lt.${onlyIfFree})`)}`
    : "";
  return rows(
    await supabaseFetch(
      fetchImpl,
      env,
      `/rest/v1/tenants?id=eq.${tenantId}${filter}&select=id`,
      {
        method: "PATCH",
        body: JSON.stringify({ publish_started_at: value }),
        headers: { prefer: "return=representation" },
      },
    ),
    "publish_mark",
  );
}

/**
 * «Publicar cambios»: lanza el workflow que reconstruye la tienda con el catálogo del panel.
 * La marca `tenants.publish_started_at` se
 * reclama de forma atómica (un solo UPDATE condicionado): dos clics a la vez no lanzan dos
 * builds. Si GitHub falla la marca se borra, para poder reintentar.
 */
export async function publishStore(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  fetchImpl: typeof fetch,
  now: () => number,
): Promise<PublishResult> {
  if (ctx.readOnly) throw new ApiError("tenant_read_only", 403);

  const token = env.GITHUB_PUBLISH_TOKEN?.trim() ?? "";
  const repo = env.GITHUB_REPO?.trim() ?? "";
  if (!token || !REPO_RE.test(repo)) {
    console.error("[owner-api]", "publish_not_configured");
    throw new ApiError("service_unavailable", 503);
  }

  const tenant = asRecord(
    (
      await rows(
        await supabaseFetch(
          fetchImpl,
          env,
          `/rest/v1/tenants?id=eq.${ctx.tenantId}&select=branding`,
        ),
        "publish_tenant",
      )
    )[0],
  );
  if (!tenant) throw new ApiError("service_unavailable", 503);
  // `theme_id` no es columna: agency-api lo guarda dentro de `branding` (jsonb).
  const branding = asRecord(tenant["branding"]);
  const brandingTheme = branding?.["theme_id"];
  const themeId =
    typeof brandingTheme === "string" && brandingTheme.trim() !== ""
      ? brandingTheme.trim()
      : DEFAULT_THEME_ID;

  // Sin dependencia de core: solo se reenvía algo con forma de id (minúsculas, números y guiones).
  const lookId = (key: string): string => {
    const v = branding?.[key];
    const id = typeof v === "string" ? v.trim() : "";
    return LOOK_ID_RE.test(id) ? id : "";
  };
  const paletteId = lookId("palette_id");
  const fontPairId = lookId("font_pair_id");
  const accentId = lookId("accent_override");

  const storeUrl = await fetchStoreUrl(env, ctx, fetchImpl);
  const project = projectFromSiteUrl(storeUrl);
  if (!storeUrl || !project) throw new ApiError("publish_not_ready", 422);

  const cutoff = new Date(now() - IN_PROGRESS_MS).toISOString();
  const claimed = await setStarted(
    fetchImpl,
    env,
    ctx.tenantId,
    new Date(now()).toISOString(),
    cutoff,
  );
  if (claimed.length === 0) throw new ApiError("publish_in_progress", 409);

  let ok = false;
  try {
    const res = await fetchImpl(
      `https://api.github.com/repos/${repo}/actions/workflows/${WORKFLOW_FILE}/dispatches`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/vnd.github+json",
          "X-GitHub-Api-Version": "2022-11-28",
          "User-Agent": "owner-api",
        },
        body: JSON.stringify({
          ref: env.GITHUB_PUBLISH_REF?.trim() || "main",
          inputs: {
            publish_id: crypto.randomUUID(),
            project,
            tenant_id: ctx.tenantId,
            theme_id: themeId,
            site_url: storeUrl,
            ...(paletteId ? { palette_id: paletteId } : {}),
            ...(fontPairId ? { font_pair_id: fontPairId } : {}),
            ...(accentId ? { accent_id: accentId } : {}),
          },
        }),
        signal: AbortSignal.timeout(8000),
      },
    );
    ok = res.status === 204;
    if (!ok)
      console.error("[owner-api]", `github_dispatch_status_${res.status}`);
  } catch (err) {
    console.error("[owner-api]", safeErrorMessage(err));
  }
  if (!ok) {
    // Sin esto el dueño tendría que esperar la ventana de «en curso» tras un fallo que no fue suyo.
    await setStarted(fetchImpl, env, ctx.tenantId, null).catch(() => []);
    throw new ApiError("publish_failed", 502);
  }
  return { status: "started" };
}

/**
 * Publica después de crear, borrar u ocultar un plato (D7). Nunca hace fallar lo que el dueño
 * acaba de guardar: si ya hay una en curso, o no se puede lanzar, el plato queda guardado igual
 * y el dueño puede usar «Publicar cambios».
 */
export async function publishQuietly(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  fetchImpl: typeof fetch,
  now: () => number,
): Promise<void> {
  try {
    await publishStore(env, ctx, fetchImpl, now);
  } catch (err) {
    if (!(err instanceof ApiError && err.code === "publish_in_progress")) {
      console.error("[owner-api]", "publish_after_dish", safeErrorMessage(err));
    }
  }
}
