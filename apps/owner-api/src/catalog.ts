import type { OwnerContext } from "./auth.js";
import type { ProductInput } from "./catalog-schema.js";
import type { OwnerApiEnv } from "./env.js";
import { ApiError } from "./http.js";
import { ownPath, removePhotos } from "./photos.js";
import { callRpc, supabaseFetch } from "./supabase.js";

export type CatalogProduct = {
  sku: string;
  name: string;
  priceMinor: number;
  /** Offer price (lower than `priceMinor`); null = no offer. */
  salePriceMinor: number | null;
  /** Owner-only: warn when total stock falls below this; null = no alert. */
  lowStockAlert: number | null;
  currency: string;
  category: string | null;
  description: string;
  options: Record<string, string[]>;
  /** The cover: always the first of `imageUrls`, empty if there is no photo. */
  imageUrl: string;
  /** The photos in order (up to 6). */
  imageUrls: string[];
  /** Photo → the color it shows ({ "https://…/a.jpg": "Negro" }); a photo not listed fits every color. */
  imageColors: Record<string, string>;
  active: boolean;
  /** null = no quantity control. With `optionStock`, the sum of the sizes. */
  stock: number | null;
  /** Amount per size ({ S: 3 }), per color ({ Negro: 3 }) or per color and size ({ "Negro|S": 3 }); null = one amount for the whole product. */
  optionStock: Record<string, number> | null;
  /** Exactly as the database wrote it (microseconds); the panel sends it back when editing. */
  updatedAt: string;
};

export type SaveResult = { status: "saved"; sku: string; updatedAt: string };
export type DeleteResult = { status: "deleted" | "archived" };

const LIST_LIMIT = 500;
const SELECT =
  "sku,name,price_minor,currency,category,description,options,image_url," +
  "image_urls,active,stock,option_stock,sale_price_minor,low_stock_alert,image_colors,updated_at";

function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function text(v: unknown, field: string): string {
  if (typeof v !== "string") throw new Error(`catalog: bad ${field}`);
  return v;
}

function int(v: unknown, field: string): number {
  if (typeof v !== "number" || !Number.isInteger(v)) {
    throw new Error(`catalog: bad ${field}`);
  }
  return v;
}

function optionsMap(v: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(asRecord(v) ?? {})) {
    if (Array.isArray(value)) {
      out[key] = value.filter((x): x is string => typeof x === "string");
    }
  }
  return out;
}

function optionStockMap(v: unknown): Record<string, number> | null {
  const map = asRecord(v);
  if (!map) return null;
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(map)) {
    if (typeof value === "number" && Number.isInteger(value)) out[key] = value;
  }
  return out;
}

function imageColorsMap(v: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [url, color] of Object.entries(asRecord(v) ?? {})) {
    if (typeof color === "string") out[url] = color;
  }
  return out;
}

function imageList(row: Record<string, unknown>): string[] {
  const list = row["image_urls"];
  if (Array.isArray(list)) {
    const urls = list.filter(
      (x): x is string => typeof x === "string" && x !== "",
    );
    if (urls.length > 0) return urls;
  }
  const single = row["image_url"];
  return typeof single === "string" && single !== "" ? [single] : [];
}

function toProduct(raw: unknown): CatalogProduct {
  const row = asRecord(raw);
  if (!row) throw new Error("catalog: bad row");
  const category = row["category"];
  const stock = row["stock"];
  const imageUrls = imageList(row);
  return {
    sku: text(row["sku"], "sku"),
    name: text(row["name"], "name"),
    priceMinor: int(row["price_minor"], "price_minor"),
    salePriceMinor:
      row["sale_price_minor"] === null || row["sale_price_minor"] === undefined
        ? null
        : int(row["sale_price_minor"], "sale_price_minor"),
    lowStockAlert:
      row["low_stock_alert"] === null || row["low_stock_alert"] === undefined
        ? null
        : int(row["low_stock_alert"], "low_stock_alert"),
    currency: text(row["currency"], "currency"),
    category: typeof category === "string" && category !== "" ? category : null,
    description:
      typeof row["description"] === "string" ? row["description"] : "",
    options: optionsMap(row["options"]),
    imageUrl: imageUrls[0] ?? "",
    imageUrls,
    imageColors: imageColorsMap(row["image_colors"]),
    active: row["active"] === true,
    stock: stock === null || stock === undefined ? null : int(stock, "stock"),
    optionStock: optionStockMap(row["option_stock"]),
    updatedAt: text(row["updated_at"], "updated_at"),
  };
}

async function rows(res: Response, what: string): Promise<unknown[]> {
  if (!res.ok) {
    console.error("[owner-api]", `${what}_status_${res.status}`);
    throw new ApiError("service_unavailable", 503);
  }
  const body: unknown = await res.json();
  if (!Array.isArray(body)) throw new Error(`${what}: not a list`);
  return body;
}

/** The products of the owner's business, by name, with the newest change time. */
export async function listCatalog(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  fetchImpl: typeof fetch,
): Promise<{ products: CatalogProduct[]; updatedAt: string | null }> {
  const res = await supabaseFetch(
    fetchImpl,
    env,
    `/rest/v1/catalog_items?tenant_id=eq.${ctx.tenantId}` +
      `&select=${SELECT}&order=name.asc&limit=${LIST_LIMIT}`,
  );
  const products = (await rows(res, "catalog_list")).map(toProduct);
  let updatedAt: string | null = null;
  for (const p of products) {
    if (updatedAt === null || Date.parse(p.updatedAt) > Date.parse(updatedAt)) {
      updatedAt = p.updatedAt;
    }
  }
  return { products, updatedAt };
}

/** The photo must live in this business's folder (R2 or the Supabase bucket), and nowhere else. */
function checkPhoto(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  imageUrl: string,
): void {
  if (ownPath(env, ctx, imageUrl) === null) {
    throw new ApiError("photo_path_invalid", 400);
  }
}

function writable(ctx: OwnerContext): void {
  if (ctx.readOnly) throw new ApiError("tenant_read_only", 403);
}

async function saveRpc(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  sku: string | null,
  input: ProductInput,
  editing: boolean,
  fetchImpl: typeof fetch,
): Promise<SaveResult> {
  const out = asRecord(
    await callRpc(fetchImpl, env, "save_catalog_item", {
      p_tenant: ctx.tenantId,
      p_sku: sku,
      p_name: input.name,
      p_price_minor: input.priceMinor,
      p_currency: ctx.currency,
      p_category: input.category,
      p_description: input.description,
      p_options: input.options,
      p_image_url: input.imageUrls[0] ?? "",
      p_image_urls: input.imageUrls,
      p_active: input.active,
      p_stock: input.stock ?? null,
      p_expected_updated_at: editing ? input.expectedUpdatedAt : null,
      p_clear_stock: editing && input.stock === null,
      // Absent = leave the sizes alone; null = back to one amount.
      p_option_stock: input.optionStock ?? null,
      p_clear_option_stock: editing && input.optionStock === null,
      // Always sent: leaving it out would erase the offer (null = no offer).
      p_sale_price_minor: input.salePriceMinor,
      // Always sent, like the offer: leaving it out would erase the alert.
      p_low_stock_alert: input.lowStockAlert,
      // Always sent, like the offer: leaving it out would erase the photo of each color.
      p_image_colors: input.imageColors,
    }),
  );
  const status = out?.["status"];
  if (status === "sku_in_use") throw new ApiError("sku_in_use", 409);
  if (status === "changed") throw new ApiError("catalog_changed", 409);
  if (status === "not_found") throw new ApiError("product_not_found", 404);
  if (status === "option_stock_mismatch") {
    throw new ApiError("invalid_product", 400, "option_stock");
  }
  if (status === "image_colors_mismatch") {
    throw new ApiError("invalid_product", 400, "photo");
  }
  if (status !== "saved") throw new Error("save_catalog_item: bad answer");
  // Files of photos this product stopped using (the database says which; one that another product
  // still uses is not listed). A failure here is only logged: the product is already saved.
  const removed = out?.["removed_image_urls"];
  if (Array.isArray(removed) && removed.length > 0) {
    await removePhotos(
      env,
      ctx,
      removed.filter((x): x is string => typeof x === "string"),
      fetchImpl,
    );
  }
  return {
    status,
    sku: text(out?.["sku"], "sku"),
    updatedAt: text(out?.["updated_at"], "updated_at"),
  };
}

/** Creates a product; without `sku` the database generates it while it holds the business lock. */
export async function createProduct(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  input: ProductInput,
  fetchImpl: typeof fetch,
): Promise<SaveResult> {
  writable(ctx);
  for (const url of input.imageUrls) checkPhoto(env, ctx, url);
  return saveRpc(env, ctx, input.sku ?? null, input, false, fetchImpl);
}

/** Edits the product `sku` of this business; refuses if it changed since the panel loaded it. */
export async function updateProduct(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  sku: string,
  input: ProductInput,
  fetchImpl: typeof fetch,
): Promise<SaveResult> {
  writable(ctx);
  if (input.expectedUpdatedAt === null) throw new ApiError("invalid_body", 400);
  for (const url of input.imageUrls) checkPhoto(env, ctx, url);
  return saveRpc(env, ctx, sku, input, true, fetchImpl);
}

/** Deletes the product; if it already has orders it is only hidden (`active = false`) and keeps its photos. */
export async function deleteProduct(
  env: OwnerApiEnv,
  ctx: OwnerContext,
  sku: string,
  fetchImpl: typeof fetch,
): Promise<DeleteResult> {
  writable(ctx);
  const out = asRecord(
    await callRpc(fetchImpl, env, "delete_catalog_item", {
      p_tenant: ctx.tenantId,
      p_sku: sku,
    }),
  );
  const status = out?.["status"];
  if (status === "not_found") throw new ApiError("product_not_found", 404);
  if (status !== "deleted" && status !== "archived") {
    throw new Error("delete_catalog_item: bad answer");
  }
  const removed = out?.["removed_image_urls"];
  if (Array.isArray(removed) && removed.length > 0) {
    await removePhotos(
      env,
      ctx,
      removed.filter((x): x is string => typeof x === "string"),
      fetchImpl,
    );
  }
  return { status };
}
