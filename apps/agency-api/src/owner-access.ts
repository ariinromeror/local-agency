import type { AgencyApiEnv } from "./env.js";
import { ApiError, badRequest, conflict, notFound } from "./http-errors.js";
import { supabaseFetch } from "./supabase.js";

export type OwnerAccess = { email: string | null; panel_url: string };
export type OwnerChange = {
  email: string;
  status: "replaced" | "linked" | "already_linked";
  panel_url: string;
};
export type OwnerLink = {
  email: string;
  status: "linked" | "already_linked";
  panel_url: string;
};

/** Longest address an email can have (RFC 5321). */
const MAX_EMAIL_LENGTH = 254;
/** `algo@algo.algo`: no spaces, exactly one `@`, a dot in the domain with text on both sides. */
const EMAIL_SHAPE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;

/**
 * The email from the request body, trimmed and in lower case (the same form the database uses
 * to find the user). Anything else is a 400 BEFORE Supabase is called.
 */
export function parseOwnerEmail(body: unknown): string {
  if (!body || typeof body !== "object") throw badRequest("invalid_body");
  const raw = (body as Record<string, unknown>).email;
  const email = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (email.length > MAX_EMAIL_LENGTH || !EMAIL_SHAPE.test(email)) {
    throw badRequest("invalid_owner_email");
  }
  return email;
}

/** Where the owner signs in. Set in `[vars]`; without it the CRM would show a wrong address. */
function panelUrl(env: AgencyApiEnv): string {
  const url = (env.OWNER_PANEL_URL ?? "").trim().replace(/\/$/, "");
  if (!url.startsWith("https://") && !url.startsWith("http://127.0.0.1")) {
    throw new ApiError("config_owner_panel_url", 500);
  }
  return url;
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

/** Auth answers 422 `email_exists` when the user is already there: that is fine, we link it. */
async function userAlreadyExists(res: Response): Promise<boolean> {
  if (res.status !== 422) return false;
  try {
    const body = (await res.json()) as { error_code?: unknown; msg?: unknown };
    return (
      body.error_code === "email_exists" ||
      (typeof body.msg === "string" && /already.*registered/i.test(body.msg))
    );
  } catch {
    return false;
  }
}

/** The owner's email and the panel address; `email` is null while the business has no owner. */
export async function getOwnerAccess(
  env: AgencyApiEnv,
  tenantId: string,
): Promise<OwnerAccess> {
  const panel_url = panelUrl(env);
  const res = await supabaseFetch(env, "/rest/v1/rpc/tenant_owner_email", {
    method: "POST",
    body: JSON.stringify({ p_tenant: tenantId }),
  });
  // Only the status goes in the message: the body may carry the owner's email.
  if (!res.ok) throw new Error(`tenant_owner_email failed (${res.status})`);
  const email = (await res.json()) as unknown;
  return { email: typeof email === "string" ? email : null, panel_url };
}

/** Makes the Auth user (no password) if it does not exist; an existing one is fine. */
async function ensureAuthUser(env: AgencyApiEnv, email: string): Promise<void> {
  const created = await supabaseFetch(env, "/auth/v1/admin/users", {
    method: "POST",
    body: JSON.stringify({ email, email_confirm: true }),
  });
  if (!created.ok && !(await userAlreadyExists(created))) {
    // No detail: the answer of Auth can repeat the email, and the email is not logged.
    throw new Error(`auth admin create user failed (${created.status})`);
  }
}

/**
 * Gives the owner access: makes the Auth user (the first sign-in works with a code sent to this
 * email, no password) if it does not exist, then links it to the business.
 */
export async function linkOwner(
  env: AgencyApiEnv,
  tenantId: string,
  email: string,
): Promise<OwnerLink> {
  const panel_url = panelUrl(env);
  await ensureAuthUser(env, email);

  const linked = await supabaseFetch(env, "/rest/v1/rpc/link_tenant_owner", {
    method: "POST",
    body: JSON.stringify({ p_tenant: tenantId, p_email: email }),
  });
  if (!linked.ok) {
    const message = await rpcMessage(linked);
    if (message.includes("email in use")) throw conflict("owner_email_in_use");
    if (message.includes("tenant not found")) {
      throw notFound("tenant_not_found");
    }
    throw new Error(`link_tenant_owner failed (${linked.status})`);
  }
  const status = (await linked.json()) as unknown;
  if (status !== "linked" && status !== "already_linked") {
    throw new Error("link_tenant_owner answered an unknown status");
  }
  return { email, status, panel_url };
}

/**
 * Changes the owner: the previous owner(s) lose access and this email takes over. The previous
 * Auth account is kept (it can be linked to another business later).
 */
export async function replaceOwner(
  env: AgencyApiEnv,
  tenantId: string,
  email: string,
): Promise<OwnerChange> {
  const panel_url = panelUrl(env);
  await ensureAuthUser(env, email);

  const res = await supabaseFetch(env, "/rest/v1/rpc/replace_tenant_owner", {
    method: "POST",
    body: JSON.stringify({ p_tenant: tenantId, p_email: email }),
  });
  if (!res.ok) {
    const message = await rpcMessage(res);
    if (message.includes("email in use")) throw conflict("owner_email_in_use");
    if (message.includes("tenant not found")) {
      throw notFound("tenant_not_found");
    }
    throw new Error(`replace_tenant_owner failed (${res.status})`);
  }
  const status = (await res.json()) as unknown;
  if (
    status !== "replaced" &&
    status !== "linked" &&
    status !== "already_linked"
  ) {
    throw new Error("replace_tenant_owner answered an unknown status");
  }
  return { email, status, panel_url };
}
