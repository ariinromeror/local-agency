import {
  isOwnMediaUrl,
  variantKeys,
} from "@local-saas-engine/core/photo-variants";
import {
  createR2Upload,
  photoTooLarge,
  type R2Upload,
  type R2UploadRequest,
} from "@local-saas-engine/core/r2-upload";
import type { OwnerContext } from "./auth.js";
import type { OwnerApiEnv } from "./env.js";
import { ApiError } from "./http.js";
import { callRpc, supabaseFetch } from "./supabase.js";

/** Subidas de foto que un negocio puede pedir por día (UTC): frena llenar el bucket compartido. */
const DAILY_PHOTO_REQUESTS = 300;

/** Tope de fotos por negocio: la base cuenta las fotos distintas que usan sus productos. */
async function assertPhotoRoom(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  fetchImpl: typeof fetch,
): Promise<void> {
  const left = await callRpc(fetchImpl, env, "catalog_photo_quota_left", {
    p_tenant: ctx.tenantId,
  });
  if (typeof left !== "number") {
    console.error("[owner-api]", "photo_quota_bad_answer");
    throw new ApiError("service_unavailable", 503);
  }
  if (left <= 0) throw new ApiError("photo_quota_reached", 409);
}

/**
 * Three signed uploads to R2 (400, 800 and 1600 px) in this business's folder. The owner sends
 * only the sizes and the format: the name, the folder and the signature are made here, valid for
 * one path each and 15 minutes, with size, type and cache signed. Over a limit is refused before
 * anything is asked.
 */
export async function createR2PhotoUpload(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  request: R2UploadRequest,
  fetchImpl: typeof fetch,
  now: Date,
): Promise<R2Upload> {
  if (ctx.readOnly) throw new ApiError("tenant_read_only", 403);
  if (photoTooLarge(request.sizes)) throw new ApiError("photo_too_large", 413);
  const publicBase = env.MEDIA_PUBLIC_BASE?.trim() ?? "";
  const accountId = env.R2_ACCOUNT_ID?.trim() ?? "";
  const accessKeyId = env.R2_ACCESS_KEY_ID?.trim() ?? "";
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY?.trim() ?? "";
  if (!publicBase || !accountId || !accessKeyId || !secretAccessKey) {
    console.error("[owner-api]", "r2_not_configured");
    throw new ApiError("service_unavailable", 503);
  }
  await assertPhotoRoom(env, ctx, fetchImpl);
  const allowed = await callRpc(fetchImpl, env, "claim_photo_upload", {
    p_tenant: ctx.tenantId,
    p_max: DAILY_PHOTO_REQUESTS,
  });
  if (allowed !== true) {
    if (allowed !== false) {
      console.error("[owner-api]", "photo_upload_bad_answer");
      throw new ApiError("service_unavailable", 503);
    }
    throw new ApiError("photo_upload_limit_reached", 429);
  }
  return createR2Upload({
    ...request,
    accountId,
    accessKeyId,
    secretAccessKey,
    publicBase,
    tenantId: ctx.tenantId,
    now,
  });
}

export type OwnPhoto = { store: "r2" | "supabase"; key: string };

/**
 * Where a photo URL of this business lives (R2 or the Supabase bucket) and its key, or null if it
 * is not one of its own.
 */
export function ownPath(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  url: string,
): OwnPhoto | null {
  const media = env.MEDIA_PUBLIC_BASE?.trim() ?? "";
  if (media !== "") {
    const own = isOwnMediaUrl(media, ctx.tenantId, url);
    if (own)
      return { store: "r2", key: `${ctx.tenantId}/${own.stem}-800.${own.ext}` };
  }
  const base = (env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  const prefix = `${base}/storage/v1/object/public/catalog-photos/${ctx.tenantId}/`;
  const file = url.startsWith(prefix) ? url.slice(prefix.length) : "";
  if (!/^[A-Za-z0-9._-]+$/.test(file) || file.includes("..")) return null;
  return { store: "supabase", key: `${ctx.tenantId}/${file}` };
}

/**
 * Deletes the files of photos that are no longer used: the three versions of each R2 photo and
 * the file of each Supabase one. Only this business's own files are touched. It never throws: if
 * a store fails the product is already saved (or deleted), so the failure is only logged and the
 * owner sees nothing.
 */
export async function removePhotos(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  urls: string[],
  fetchImpl: typeof fetch,
): Promise<void> {
  const own = urls
    .map((u) => ownPath(env, ctx, u))
    .filter((p): p is OwnPhoto => p !== null);
  const r2Keys = own
    .filter((p) => p.store === "r2")
    .flatMap((p) => variantKeys(p.key));
  const paths = own.filter((p) => p.store === "supabase").map((p) => p.key);
  if (r2Keys.length > 0) {
    try {
      if (!env.MEDIA) throw new Error("no MEDIA binding");
      await env.MEDIA.delete(r2Keys);
    } catch {
      console.error("[owner-api]", "photo_delete_r2_failed");
    }
  }
  if (paths.length === 0) return;
  try {
    const res = await supabaseFetch(
      fetchImpl,
      env,
      "/storage/v1/object/catalog-photos",
      { method: "DELETE", body: JSON.stringify({ prefixes: paths }) },
    );
    if (!res.ok)
      console.error("[owner-api]", `photo_delete_status_${res.status}`);
  } catch {
    // supabaseFetch already logged the cause.
  }
}
