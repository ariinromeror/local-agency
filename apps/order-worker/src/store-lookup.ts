import { OrderStoreError } from "./orders-store.js";
import {
  supabaseConfig,
  supabaseHeaders,
  type SupabaseEnv,
} from "./supabase-rest.js";

/** The business a shop website (Origin) belongs to. */
export type Store = {
  tenantId: string;
  name: string;
  currency: string;
  telegramChatId: string | null;
  siteUrl: string;
};

type Deps = {
  fetchImpl?: typeof fetch;
  now?: () => number;
  foundTtlMs?: number;
  missingTtlMs?: number;
};

const MAX_ENTRIES = 1000;

const unavailable = (message: string) =>
  new OrderStoreError("store_unavailable", message);

function textOrNull(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null;
}

function parseRow(row: unknown): Store {
  const r = (row ?? {}) as Record<string, unknown>;
  const tenantId = textOrNull(r.tenant_id);
  const name = textOrNull(r.name);
  const currency = textOrNull(r.currency);
  const siteUrl = textOrNull(r.site_url);
  if (!tenantId || !name || !currency || !siteUrl) {
    throw unavailable("unexpected store_for_origin response");
  }
  return {
    tenantId,
    name,
    currency,
    telegramChatId: textOrNull(r.telegram_chat_id),
    siteUrl,
  };
}

/**
 * Finds the store of a website through `store_for_origin`, with a per-isolate cache
 * (60 s when found, 30 s when not). Fails closed: any failure throws `store_unavailable`
 * and is never cached.
 */
export function createStoreLookup(deps: Deps = {}) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;
  const foundTtlMs = deps.foundTtlMs ?? 60_000;
  const missingTtlMs = deps.missingTtlMs ?? 30_000;
  const cache = new Map<string, { store: Store | null; expiresAt: number }>();

  async function find(env: SupabaseEnv, origin: string): Promise<Store | null> {
    const hit = cache.get(origin);
    if (hit && hit.expiresAt > now()) return hit.store;

    const cfg = supabaseConfig(env);
    if (!cfg) throw unavailable("store lookup not configured");

    let res: Response;
    try {
      res = await fetchImpl(`${cfg.base}/rest/v1/rpc/store_for_origin`, {
        method: "POST",
        headers: supabaseHeaders(cfg),
        body: JSON.stringify({ p_origin: origin }),
      });
    } catch {
      throw unavailable("store lookup unreachable");
    }
    if (!res.ok) {
      // Not echoing the body: it is not ours to log.
      throw unavailable(`store_for_origin failed (${res.status})`);
    }

    let rows: unknown;
    try {
      rows = await res.json();
    } catch {
      throw unavailable("unexpected store_for_origin response");
    }
    if (!Array.isArray(rows) || rows.length > 1) {
      throw unavailable("unexpected store_for_origin response");
    }
    const store = rows.length === 0 ? null : parseRow(rows[0]);

    cache.delete(origin);
    if (cache.size >= MAX_ENTRIES) {
      const oldest = cache.keys().next().value;
      if (oldest !== undefined) cache.delete(oldest);
    }
    cache.set(origin, {
      store,
      expiresAt: now() + (store ? foundTtlMs : missingTtlMs),
    });
    return store;
  }

  return { find };
}
