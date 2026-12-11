import {
  checkProductInput,
  type ProductInput,
} from "@local-saas-engine/core/product-input";
import {
  isOwnMediaUrl,
  variantKeys,
} from "@local-saas-engine/core/photo-variants";
import {
  createR2Upload,
  parseR2UploadRequest,
  photoTooLarge,
  type R2Upload,
  type R2UploadRequest,
} from "@local-saas-engine/core/r2-upload";
import type { AgencyApiEnv } from "./env.js";
import { ApiError, badRequest, notFound } from "./http-errors.js";
import { supabaseFetch } from "./supabase.js";

/** Same limit as the database (`import_catalog_items`). */
const MAX_IMPORT_ROWS = 200;
const LIST_LIMIT = 1000;

export type AdminProduct = {
  sku: string;
  name: string;
  priceMinor: number;
  category: string | null;
  description: string;
  options: Record<string, string[]>;
  imageUrls: string[];
  active: boolean;
  stock: number | null;
  optionStock: Record<string, number> | null;
  /** Precio de oferta (menor que `priceMinor`); null = sin oferta. */
  salePriceMinor: number | null;
  /** Aviso cuando el total baje de este número; null = sin aviso. */
  lowStockAlert: number | null;
  /** Foto → color al que pertenece. Una foto que no aparece sirve para todos. */
  imageColors: Record<string, string>;
  updatedAt: string;
};

type ImportRowResult = {
  row: number;
  sku?: string;
  status: "created" | "updated" | "unchanged" | "error";
  error?: string;
};

export type ImportResult = {
  status: "ok" | "rejected";
  dry_run: boolean;
  counts: { created: number; updated: number; unchanged: number };
  rows: ImportRowResult[];
};

function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function supabaseBase(env: AgencyApiEnv): string {
  return env.SUPABASE_URL.trim().replace(/\/+$/, "");
}

/** The folder of this business inside the public photo bucket. */
function photoPrefix(env: AgencyApiEnv, tenantId: string): string {
  return `${supabaseBase(env)}/storage/v1/object/public/catalog-photos/${tenantId}/`;
}

type OwnPhoto = { store: "r2" | "supabase"; key: string };

/**
 * Where a photo URL of this business lives (R2 or the Supabase bucket) and its key, or null if it
 * is not one of its own.
 */
function ownPath(
  env: AgencyApiEnv,
  tenantId: string,
  url: string,
): OwnPhoto | null {
  const media = env.MEDIA_PUBLIC_BASE?.trim() ?? "";
  if (media !== "") {
    const own = isOwnMediaUrl(media, tenantId, url);
    if (own) {
      return { store: "r2", key: `${tenantId}/${own.stem}-800.${own.ext}` };
    }
  }
  const prefix = photoPrefix(env, tenantId);
  const file = url.startsWith(prefix) ? url.slice(prefix.length) : "";
  if (!/^[A-Za-z0-9._-]+$/.test(file) || file.includes("..")) return null;
  return { store: "supabase", key: `${tenantId}/${file}` };
}

function toProduct(raw: unknown): AdminProduct {
  const row = asRecord(raw);
  if (!row) throw new Error("catalog: bad row");
  const str = (k: string): string => {
    const v = row[k];
    if (typeof v !== "string") throw new Error(`catalog: bad ${k}`);
    return v;
  };
  const price = row["price_minor"];
  if (typeof price !== "number") throw new Error("catalog: bad price_minor");
  const list = row["image_urls"];
  let imageUrls = Array.isArray(list)
    ? list.filter((x): x is string => typeof x === "string" && x !== "")
    : [];
  if (imageUrls.length === 0 && typeof row["image_url"] === "string") {
    imageUrls = row["image_url"] === "" ? [] : [row["image_url"]];
  }
  const options: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(asRecord(row["options"]) ?? {})) {
    if (Array.isArray(v)) {
      options[k] = v.filter((x): x is string => typeof x === "string");
    }
  }
  const map = asRecord(row["option_stock"]);
  const optionStock: Record<string, number> | null = map
    ? Object.fromEntries(
        Object.entries(map).filter(
          (e): e is [string, number] => typeof e[1] === "number",
        ),
      )
    : null;
  const imageColors: Record<string, string> = {};
  for (const [k, v] of Object.entries(asRecord(row["image_colors"]) ?? {})) {
    if (typeof v === "string") imageColors[k] = v;
  }
  const category = row["category"];
  const stock = row["stock"];
  const sale = row["sale_price_minor"];
  const low = row["low_stock_alert"];
  return {
    sku: str("sku"),
    name: str("name"),
    priceMinor: price,
    category: typeof category === "string" && category !== "" ? category : null,
    description:
      typeof row["description"] === "string" ? row["description"] : "",
    options,
    imageUrls,
    active: row["active"] === true,
    stock: typeof stock === "number" ? stock : null,
    optionStock,
    salePriceMinor: typeof sale === "number" ? sale : null,
    lowStockAlert: typeof low === "number" ? low : null,
    imageColors,
    updatedAt: str("updated_at"),
  };
}

/** The products of a business, by name (up to 1000). */
export async function listTenantCatalog(
  env: AgencyApiEnv,
  tenantId: string,
): Promise<{ products: AdminProduct[] }> {
  const res = await supabaseFetch(
    env,
    `/rest/v1/catalog_items?tenant_id=eq.${tenantId}` +
      "&select=sku,name,price_minor,category,description,options,image_url,image_urls," +
      "active,stock,option_stock,sale_price_minor,low_stock_alert,image_colors," +
      `updated_at&order=name.asc&limit=${LIST_LIMIT}`,
  );
  if (!res.ok) throw new Error(`catalog list failed (${res.status})`);
  const body: unknown = await res.json();
  if (!Array.isArray(body)) throw new Error("catalog list: not a list");
  return { products: body.map(toProduct) };
}

/**
 * Which of the optional fields the caller really sent. The database leaves alone what is not
 * sent (an old CRM keeps working) and clears what is sent as `null`.
 */
type ImportSent = {
  salePriceMinor: boolean;
  lowStockAlert: boolean;
  imageColors: boolean;
};

type ImportRow = ProductInput & { sent: ImportSent };

export type ImportInput = { rows: ImportRow[]; dryRun: boolean };

/**
 * Validates `{ rows, dryRun? }`: every row goes through the same rules as the owner's panel and
 * a bad one names its row (1-based) and field. At most 200 rows per call.
 */
export function parseImport(raw: unknown): ImportInput {
  const body = asRecord(raw);
  const list = body?.["rows"];
  if (!body || !Array.isArray(list) || list.length === 0) {
    throw badRequest("invalid_body");
  }
  if (list.length > MAX_IMPORT_ROWS) throw badRequest("too_many_rows");
  const dry = body["dryRun"];
  if (dry !== undefined && typeof dry !== "boolean") {
    throw badRequest("invalid_body");
  }
  const rows = list.map((item, i): ImportRow => {
    const checked = checkProductInput(item);
    if (checked.ok) {
      const raw = asRecord(item) ?? {};
      const has = (k: string): boolean => raw[k] !== undefined;
      return {
        ...checked.value,
        sent: {
          salePriceMinor: has("salePriceMinor"),
          lowStockAlert: has("lowStockAlert"),
          imageColors: has("imageColors"),
        },
      };
    }
    if (checked.code === "invalid_product") {
      throw new ApiError("invalid_product", 400, {
        row: i + 1,
        field: checked.field,
      });
    }
    throw new ApiError("invalid_body", 400, { row: i + 1 });
  });
  return { rows, dryRun: dry === true };
}

/**
 * What the browser wants to upload: `{ sizes, format }` (three versions, to R2). The old
 * `{ sizeBytes }` (one file, to Supabase) no longer exists: 410 `upload_contract_outdated`.
 */
export function parsePhotoRequest(raw: unknown): R2UploadRequest {
  const body = asRecord(raw);
  if (body === null || !("sizes" in body)) {
    throw new ApiError("upload_contract_outdated", 410);
  }
  const request = parseR2UploadRequest(body);
  if (request === null) throw badRequest("invalid_body");
  return request;
}

/** `{ skus }` of the products to delete: 1 to 200 non-empty texts. */
export function parseDeleteRequest(raw: unknown): string[] {
  const skus = asRecord(raw)?.["skus"];
  if (
    !Array.isArray(skus) ||
    skus.length === 0 ||
    !skus.every((s): s is string => typeof s === "string" && s.length > 0)
  ) {
    throw badRequest("invalid_body");
  }
  if (skus.length > MAX_IMPORT_ROWS) throw badRequest("too_many_skus");
  return skus;
}

/** PostgREST puts the text of a `raise exception` in `message`; anything else gives "". */
async function rpcMessage(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { message?: unknown };
    return typeof body.message === "string" ? body.message : "";
  } catch {
    return "";
  }
}

/**
 * Deletes files nobody uses anymore: the three versions of each R2 photo and the file of each
 * Supabase one. Never throws: the import is already saved.
 */
async function removePhotos(
  env: AgencyApiEnv,
  tenantId: string,
  urls: string[],
): Promise<void> {
  const own = urls
    .map((u) => ownPath(env, tenantId, u))
    .filter((p): p is OwnPhoto => p !== null);
  const r2Keys = own
    .filter((p) => p.store === "r2")
    .flatMap((p) => variantKeys(p.key));
  const prefixes = own.filter((p) => p.store === "supabase").map((p) => p.key);
  if (r2Keys.length > 0) {
    try {
      if (!env.MEDIA) throw new Error("no MEDIA binding");
      await env.MEDIA.delete(r2Keys);
    } catch {
      console.error("[agency-api]", "photo_delete_r2_failed");
    }
  }
  if (prefixes.length === 0) return;
  try {
    const res = await supabaseFetch(env, "/storage/v1/object/catalog-photos", {
      method: "DELETE",
      body: JSON.stringify({ prefixes }),
    });
    if (!res.ok) console.error("[agency-api]", `photo_delete_${res.status}`);
  } catch {
    // The request itself failed; the files stay and nothing else is affected.
  }
}

/**
 * Saves (or, with `dryRun`, only checks) the rows of an import in one go: all or nothing. A
 * rejected import is a normal answer (HTTP 200) with the problem rows marked.
 */
export async function importCatalog(
  env: AgencyApiEnv,
  tenantId: string,
  input: ImportInput,
): Promise<ImportResult> {
  input.rows.forEach((row, i) => {
    for (const url of row.imageUrls) {
      if (ownPath(env, tenantId, url) === null) {
        throw new ApiError("photo_path_invalid", 400, { row: i + 1 });
      }
    }
  });

  const res = await supabaseFetch(env, "/rest/v1/rpc/import_catalog_items", {
    method: "POST",
    body: JSON.stringify({
      p_tenant: tenantId,
      p_dry_run: input.dryRun,
      p_rows: input.rows.map((r) => ({
        sku: r.sku ?? null,
        name: r.name,
        price_minor: r.priceMinor,
        category: r.category,
        description: r.description,
        options: r.options,
        image_urls: r.imageUrls,
        active: r.active,
        stock: r.stock ?? null,
        option_stock: r.optionStock ?? null,
        ...(r.sent.salePriceMinor && { sale_price_minor: r.salePriceMinor }),
        ...(r.sent.lowStockAlert && { low_stock_alert: r.lowStockAlert }),
        ...(r.sent.imageColors && { image_colors: r.imageColors }),
      })),
    }),
  });
  if (!res.ok) {
    const message = await rpcMessage(res);
    if (message.includes("tenant not found")) {
      throw notFound("tenant_not_found");
    }
    throw new Error(`import_catalog_items failed (${res.status})`);
  }
  const out = asRecord(await res.json());
  const counts = asRecord(out?.["counts"]);
  const rows = out?.["rows"];
  if (
    !out ||
    !counts ||
    !Array.isArray(rows) ||
    (out["status"] !== "ok" && out["status"] !== "rejected")
  ) {
    throw new Error("import_catalog_items: bad answer");
  }
  const removed = out["removed_image_urls"];
  if (Array.isArray(removed)) {
    await removePhotos(
      env,
      tenantId,
      removed.filter((u): u is string => typeof u === "string"),
    );
  }
  return {
    status: out["status"],
    dry_run: out["dry_run"] === true,
    counts: {
      created: Number(counts["created"] ?? 0),
      updated: Number(counts["updated"] ?? 0),
      unchanged: Number(counts["unchanged"] ?? 0),
    },
    rows: rows as ImportRowResult[],
  };
}

type DeleteResult = {
  deleted: number;
  archived: number;
  not_found: number;
};

/**
 * Deletes up to 200 products in one database call. Those with orders are hidden instead (the
 * database decides). The photos nobody uses anymore are removed afterwards; if that fails the
 * products are already gone, so the answer is still OK.
 */
export async function deleteProducts(
  env: AgencyApiEnv,
  tenantId: string,
  skus: string[],
): Promise<DeleteResult> {
  const res = await supabaseFetch(env, "/rest/v1/rpc/delete_catalog_items", {
    method: "POST",
    body: JSON.stringify({ p_tenant: tenantId, p_skus: skus }),
  });
  if (!res.ok) throw new Error(`delete_catalog_items failed (${res.status})`);
  const out = asRecord(await res.json());
  const results = out?.["results"];
  if (!out || !Array.isArray(results)) {
    throw new Error("delete_catalog_items: bad answer");
  }
  const count = (status: string) =>
    results.filter((r) => asRecord(r)?.["status"] === status).length;
  const removed = out["removed_image_urls"];
  if (Array.isArray(removed)) {
    await removePhotos(
      env,
      tenantId,
      removed.filter((u): u is string => typeof u === "string"),
    );
  }
  return {
    deleted: count("deleted"),
    archived: count("archived"),
    not_found: count("not_found"),
  };
}

/** Tope de fotos por negocio: la base cuenta las fotos distintas que usan sus productos. */
async function assertPhotoRoom(
  env: AgencyApiEnv,
  tenantId: string,
): Promise<void> {
  const quota = await supabaseFetch(
    env,
    "/rest/v1/rpc/catalog_photo_quota_left",
    {
      method: "POST",
      body: JSON.stringify({ p_tenant: tenantId }),
    },
  );
  if (!quota.ok) throw new Error(`photo quota failed (${quota.status})`);
  const left: unknown = await quota.json();
  if (typeof left !== "number") throw new Error("photo quota: bad answer");
  if (left <= 0) throw new ApiError("photo_quota_reached", 409);
}

/**
 * Three signed uploads to R2 (400, 800 and 1600 px) in this business's folder (the business comes
 * from the URL of the request, never from the body). Same rules as owner-api.
 */
export async function createTenantR2PhotoUpload(
  env: AgencyApiEnv,
  tenantId: string,
  request: R2UploadRequest,
  now: Date,
): Promise<R2Upload> {
  if (photoTooLarge(request.sizes)) throw new ApiError("photo_too_large", 413);
  const publicBase = env.MEDIA_PUBLIC_BASE?.trim() ?? "";
  const accountId = env.R2_ACCOUNT_ID?.trim() ?? "";
  const accessKeyId = env.R2_ACCESS_KEY_ID?.trim() ?? "";
  const secretAccessKey = env.R2_SECRET_ACCESS_KEY?.trim() ?? "";
  if (!publicBase || !accountId || !accessKeyId || !secretAccessKey) {
    console.error("[agency-api]", "r2_not_configured");
    throw new ApiError("service_unavailable", 503);
  }
  await assertPhotoRoom(env, tenantId);
  return createR2Upload({
    ...request,
    accountId,
    accessKeyId,
    secretAccessKey,
    publicBase,
    tenantId,
    now,
  });
}
