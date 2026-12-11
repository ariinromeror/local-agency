/** Bindings needed to talk to Supabase REST with the service-role key. */
export type SupabaseEnv = {
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
};

export type SupabaseConfig = { base: string; key: string };

export function supabaseConfig(env: SupabaseEnv): SupabaseConfig | null {
  const url = env.SUPABASE_URL?.trim() ?? "";
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim() ?? "";
  if (!url.startsWith("https://") || key === "") return null;
  return { base: url.replace(/\/+$/, ""), key };
}

export function supabaseHeaders(
  cfg: SupabaseConfig,
  extra: Record<string, string> = {},
): Record<string, string> {
  return {
    apikey: cfg.key,
    authorization: `Bearer ${cfg.key}`,
    "content-type": "application/json",
    ...extra,
  };
}
