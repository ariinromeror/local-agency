import type { AgencyApiEnv } from "./env.js";

function supabaseHeaders(env: AgencyApiEnv): HeadersInit {
  return {
    apikey: env.SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
    Accept: "application/json",
    "Content-Type": "application/json",
  };
}

function supabaseBase(env: AgencyApiEnv): string {
  return env.SUPABASE_URL.replace(/\/$/, "");
}

export async function supabaseFetch(
  env: AgencyApiEnv,
  pathAndQuery: string,
  init?: RequestInit,
): Promise<Response> {
  const headers = {
    ...supabaseHeaders(env),
    ...(init?.headers ?? {}),
  };
  return fetch(`${supabaseBase(env)}${pathAndQuery}`, { ...init, headers });
}

export function safeErrorMessage(err: unknown): string {
  const message = err instanceof Error ? err.message : "unknown_error";
  return message
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .replace(
      /eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+/g,
      "[redacted]",
    );
}
