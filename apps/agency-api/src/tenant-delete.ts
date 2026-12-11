import { isUuid, type AgencyApiEnv } from "./env.js";
import { dispatchUnpublishWorkflow, parseStoreUrl } from "./github-publish.js";
import { ApiError, badRequest, conflict, notFound } from "./http-errors.js";
import { supabaseFetch } from "./supabase.js";
import { getTenant } from "./tenants.js";

const BUCKET = "catalog-photos";
/** Files listed (and deleted) per round. */
const LIST_PAGE = 100;
/** A folder that still has files after this many rounds is stuck: stop instead of looping. */
const MAX_ROUNDS = 100;
/** Keys listed (and deleted) per round in R2 (`delete` takes up to 1000). */
const R2_PAGE = 1000;
const MAX_CONFIRM_LENGTH = 200;

export type DeleteSummary = {
  name: string;
  slug: string;
  status: string;
  products: number;
  photos: number;
  orders: number;
  payments: number;
};

export type DeleteTenantResult = {
  deleted: true;
  photos_removed: number;
  /** `kept`: the owner has another business (or Auth could not remove the account). */
  owner_access: "removed" | "kept" | "none";
  address: "queued" | "none" | "failed";
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** `{ confirm }`: the name typed by the person. The business itself always comes from the URL. */
export function parseDeleteTenant(raw: unknown): string {
  const confirm = asRecord(raw)?.["confirm"];
  if (
    typeof confirm !== "string" ||
    confirm.length === 0 ||
    confirm.length > MAX_CONFIRM_LENGTH
  ) {
    throw badRequest("invalid_body");
  }
  return confirm;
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

/** The answers the database gives on purpose, with the HTTP status each one deserves. */
async function failFromRpc(res: Response, rpc: string): Promise<never> {
  const message = await rpcMessage(res);
  if (message.includes("tenant_not_found")) throw notFound("tenant_not_found");
  if (message.includes("tenant_protected")) {
    throw new ApiError("tenant_protected", 403);
  }
  if (message.includes("tenant_not_paused")) {
    throw conflict("tenant_not_paused");
  }
  if (message.includes("confirm_mismatch")) throw conflict("confirm_mismatch");
  // Only the status: the body could carry the business's name.
  throw new Error(`${rpc} failed (${res.status})`);
}

/** What would be lost, in numbers, for the confirmation. */
export async function getDeleteSummary(
  env: AgencyApiEnv,
  tenantId: string,
): Promise<DeleteSummary> {
  const res = await supabaseFetch(env, "/rest/v1/rpc/tenant_delete_summary", {
    method: "POST",
    body: JSON.stringify({ p_tenant: tenantId }),
  });
  if (!res.ok) return failFromRpc(res, "tenant_delete_summary");
  const out = asRecord(await res.json());
  if (!out) throw new Error("tenant_delete_summary answered an unknown shape");
  const count = (key: string) => Number(out[key] ?? 0);
  return {
    name: String(out["name"] ?? ""),
    slug: String(out["slug"] ?? ""),
    status: String(out["status"] ?? ""),
    products: count("products"),
    photos: count("photos"),
    orders: count("orders"),
    payments: count("payments"),
  };
}

/** Nothing is deleted: the database only checks (exists, paused, not internal, exact name). */
async function check(
  env: AgencyApiEnv,
  tenantId: string,
  confirm: string,
): Promise<void> {
  const res = await supabaseFetch(env, "/rest/v1/rpc/tenant_delete_check", {
    method: "POST",
    body: JSON.stringify({ p_tenant: tenantId, p_confirm: confirm }),
  });
  if (!res.ok) await failFromRpc(res, "tenant_delete_check");
}

/** The Auth users that belong to the business. Read BEFORE the delete: the links go with it. */
async function ownerIds(
  env: AgencyApiEnv,
  tenantId: string,
): Promise<string[]> {
  const res = await supabaseFetch(
    env,
    `/rest/v1/tenant_members?tenant_id=eq.${tenantId}&select=user_id`,
  );
  if (!res.ok) throw new Error(`tenant_members read failed (${res.status})`);
  const rows = (await res.json()) as unknown;
  if (!Array.isArray(rows)) return [];
  const ids = rows
    .map((r) => asRecord(r)?.["user_id"])
    .filter((id): id is string => typeof id === "string" && isUuid(id));
  return [...new Set(ids)];
}

/**
 * Empties the business's folder in `catalog-photos`, a batch at a time. Any failure throws, so
 * the database is not touched; running it again picks up what is left. Returns how many files
 * it removed.
 */
async function emptyPhotoFolder(
  env: AgencyApiEnv,
  tenantId: string,
): Promise<number> {
  let removed = 0;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const listed = await supabaseFetch(
      env,
      `/storage/v1/object/list/${BUCKET}`,
      {
        method: "POST",
        body: JSON.stringify({
          prefix: tenantId,
          limit: LIST_PAGE,
          offset: 0,
        }),
      },
    );
    if (!listed.ok) throw new Error(`photo_list_${listed.status}`);
    const entries = (await listed.json()) as unknown;
    const names = Array.isArray(entries)
      ? entries
          .map((e) => asRecord(e)?.["name"])
          .filter((n): n is string => typeof n === "string" && n !== "")
      : [];
    if (names.length === 0) return removed;

    const res = await supabaseFetch(env, `/storage/v1/object/${BUCKET}`, {
      method: "DELETE",
      body: JSON.stringify({ prefixes: names.map((n) => `${tenantId}/${n}`) }),
    });
    if (!res.ok) throw new Error(`photo_delete_${res.status}`);
    removed += names.length;
  }
  throw new Error("photo_folder_not_empty");
}

/**
 * Empties the business's folder in R2 (`<negocio>/`), up to 1000 keys per round. Same rule as the
 * Supabase one: any failure throws before the database is touched, and running it again picks up
 * what is left. Without the `MEDIA` binding there is nothing to empty. Returns the files removed.
 */
async function emptyR2Folder(
  env: AgencyApiEnv,
  tenantId: string,
): Promise<number> {
  const bucket = env.MEDIA;
  if (!bucket) return 0;
  let removed = 0;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const listed = await bucket.list({
      prefix: `${tenantId}/`,
      limit: R2_PAGE,
    });
    const keys = listed.objects.map((o) => o.key);
    if (keys.length === 0) return removed;
    await bucket.delete(keys);
    removed += keys.length;
  }
  throw new Error("r2_folder_not_empty");
}

/**
 * Removes the Auth account of each former owner who has no other business. Runs AFTER the
 * business is gone, so it never throws: if anything fails the account is simply kept.
 */
async function removeOwnerAccess(
  env: AgencyApiEnv,
  userIds: string[],
): Promise<DeleteTenantResult["owner_access"]> {
  if (userIds.length === 0) return "none";
  let allRemoved = true;
  for (const id of userIds) {
    try {
      const rest = await supabaseFetch(
        env,
        `/rest/v1/tenant_members?user_id=eq.${id}&select=id&limit=1`,
      );
      // The links of this business are already gone, so any row left is another business.
      const rows = rest.ok ? ((await rest.json()) as unknown) : null;
      if (!Array.isArray(rows) || rows.length > 0) {
        allRemoved = false;
        continue;
      }
      const res = await supabaseFetch(env, `/auth/v1/admin/users/${id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        console.error("[agency-api]", `owner_delete_${res.status}`);
        allRemoved = false;
      }
    } catch {
      allRemoved = false;
    }
  }
  return allRemoved ? "removed" : "kept";
}

/** What deleteTenant needs from the outside; tests replace it. */
export type DeleteTenantDeps = {
  getTenant?: typeof getTenant;
  dispatchUnpublish?: typeof dispatchUnpublishWorkflow;
};

/**
 * Asks GitHub to remove `<code>.mimbri.com` (Pages domain + CNAME). The DNS key is not here: it
 * lives in the workflow. Runs AFTER the business is gone, so it never throws: if it cannot be
 * launched the answer says `failed` and the address is removed apart.
 */
async function requestAddressRemoval(
  env: AgencyApiEnv,
  siteUrl: string | null,
  dispatch: typeof dispatchUnpublishWorkflow,
): Promise<DeleteTenantResult["address"]> {
  const store = parseStoreUrl(siteUrl);
  if (!store || !store.url.endsWith(".mimbri.com")) return "none";
  try {
    await dispatch(env, { project: store.project, siteUrl: store.url });
    return "queued";
  } catch (e) {
    console.error(
      "[agency-api]",
      e instanceof Error ? e.message : "unpublish_dispatch_failed",
    );
    return "failed";
  }
}

/**
 * Deletes a business for good. Order: check (nothing touched if it fails) → photo folders (Supabase and R2) →
 * database (everything of the business goes with it) → owner's Auth account → address. A failure in the
 * photos stops BEFORE the database, and running it again finishes the job.
 */
export async function deleteTenant(
  env: AgencyApiEnv,
  tenantId: string,
  confirm: string,
  deps: DeleteTenantDeps = {},
): Promise<DeleteTenantResult> {
  await check(env, tenantId, confirm);
  const owners = await ownerIds(env, tenantId);
  // The address is read now: once the business is gone there is nothing left to read it from.
  const siteUrl =
    (await (deps.getTenant ?? getTenant)(env, tenantId))?.site_url ?? null;
  const photosRemoved =
    (await emptyPhotoFolder(env, tenantId)) +
    (await emptyR2Folder(env, tenantId));

  const res = await supabaseFetch(env, "/rest/v1/rpc/delete_tenant", {
    method: "POST",
    body: JSON.stringify({ p_tenant: tenantId, p_confirm: confirm }),
  });
  if (!res.ok) await failFromRpc(res, "delete_tenant");

  return {
    deleted: true,
    photos_removed: photosRemoved,
    owner_access: await removeOwnerAccess(env, owners),
    address: await requestAddressRemoval(
      env,
      siteUrl,
      deps.dispatchUnpublish ?? dispatchUnpublishWorkflow,
    ),
  };
}
