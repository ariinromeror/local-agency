import type { OwnerApiEnv } from "./env.js";
import { ApiError, safeErrorMessage } from "./http.js";

const SUPABASE_TIMEOUT_MS = 8000;

function supabaseBase(env: OwnerApiEnv): string {
  const url = (env.SUPABASE_URL ?? "").trim();
  const key = (env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  if (!/^https?:\/\//.test(url) || key === "") {
    // Without the secrets the Worker cannot know anybody.
    console.error("[owner-api]", "supabase_env_missing");
    throw new ApiError("service_unavailable", 503);
  }
  return url.replace(/\/+$/, "");
}

/**
 * One call to Supabase. `apikey` is always the service-role key (it only ever travels in headers
 * toward Supabase); `Authorization` is the service-role key too unless `userToken` is given.
 * A network failure or a timeout becomes 503 `service_unavailable` (detail only in the log).
 */
export async function supabaseFetch(
  fetchImpl: typeof fetch,
  env: OwnerApiEnv,
  pathAndQuery: string,
  init: {
    method?: string;
    body?: string;
    userToken?: string;
    /** Extra request headers, e.g. `Prefer: return=representation`. */
    headers?: Record<string, string>;
  } = {},
): Promise<Response> {
  const base = supabaseBase(env);
  const key = env.SUPABASE_SERVICE_ROLE_KEY.trim();
  try {
    return await fetchImpl(`${base}${pathAndQuery}`, {
      method: init.method ?? "GET",
      headers: {
        apikey: key,
        authorization: `Bearer ${init.userToken ?? key}`,
        accept: "application/json",
        "content-type": "application/json",
        ...(init.headers ?? {}),
      },
      ...(init.body === undefined ? {} : { body: init.body }),
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
    });
  } catch (err) {
    console.error("[owner-api]", safeErrorMessage(err));
    throw new ApiError("service_unavailable", 503);
  }
}

/** Calls a Postgres function with the service-role key. Any non-2xx (5xx, deadlock 40P01) → 503. */
export async function callRpc(
  fetchImpl: typeof fetch,
  env: OwnerApiEnv,
  name: string,
  args: Record<string, unknown>,
): Promise<unknown> {
  const res = await supabaseFetch(fetchImpl, env, `/rest/v1/rpc/${name}`, {
    method: "POST",
    body: JSON.stringify(args),
  });
  if (!res.ok) {
    console.error("[owner-api]", `rpc_${name}_status_${res.status}`);
    throw new ApiError("service_unavailable", 503);
  }
  return res.json();
}
