type LiveProduct = {
  sku: string;
  precio: number;
  disponible: boolean;
  /** Nombre del producto; solo para el mensaje al comprador. */
  nombre?: string;
};
export type LiveCatalog = {
  fetchedAt: string;
  source: "live" | "stale";
  closedToday: boolean;
  products: LiveProduct[];
};
import {
  supabaseConfig,
  supabaseHeaders,
  type SupabaseEnv,
} from "./supabase-rest.js";

type Deps = {
  fetchImpl?: typeof fetch;
  now?: () => number;
  ttlMs?: number;
  staleMs?: number;
};

const LIMIT = 1000;

type Entry = { value: LiveCatalog; at: number };

function toLive(rows: unknown, nowMs: number): LiveCatalog {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("panel_catalog_empty");
  }
  return {
    fetchedAt: new Date(nowMs).toISOString(),
    source: "live",
    // El panel todavía no tiene «cerrado hoy»; hasta que lo tenga, la tienda está abierta.
    closedToday: false,
    products: rows.map((raw) => {
      const r = (raw ?? {}) as Record<string, unknown>;
      if (
        typeof r["sku"] !== "string" ||
        typeof r["name"] !== "string" ||
        typeof r["price_minor"] !== "number" ||
        !Number.isInteger(r["price_minor"])
      ) {
        throw new Error("panel_catalog_bad_row");
      }
      return {
        sku: r["sku"],
        // Si hay oferta (menor que el precio normal), se cobra la oferta.
        precio:
          typeof r["sale_price_minor"] === "number" &&
          r["sale_price_minor"] > 0 &&
          r["sale_price_minor"] < r["price_minor"]
            ? r["sale_price_minor"] / 100
            : r["price_minor"] / 100,
        // Inactivo (lo apagó el dueño o se agotó) = «ya no está disponible» al pedir.
        disponible: r["active"] === true,
        nombre: r["name"],
      };
    }),
  };
}

/**
 * Catálogo vivo de un negocio con catalog_source = 'panel', leído de catalog_items por negocio.
 * Forma del catálogo vivo que usa el resto del servicio. Caché de 60 s por
 * negocio; si la base falla se sirve la última lectura de menos de 10 min como `stale`; sin
 * lectura reciente el error sube (nunca se mezcla con otro negocio).
 */
export function createPanelCatalogService(deps: Deps = {}) {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;
  const ttlMs = deps.ttlMs ?? 60_000;
  const staleMs = deps.staleMs ?? 600_000;
  const last = new Map<string, Entry>();
  const inflight = new Map<string, Promise<LiveCatalog>>();

  async function load(
    env: SupabaseEnv,
    tenantId: string,
  ): Promise<LiveCatalog> {
    const cfg = supabaseConfig(env);
    if (!cfg) throw new Error("panel_catalog_not_configured");
    const q = new URLSearchParams({
      select: "sku,name,price_minor,sale_price_minor,active",
      order: "sku.asc",
      limit: String(LIMIT),
    });
    const res = await fetchImpl(
      `${cfg.base}/rest/v1/catalog_items?tenant_id=eq.${encodeURIComponent(tenantId)}&${q}`,
      { method: "GET", headers: supabaseHeaders(cfg) },
    );
    if (!res.ok) throw new Error(`panel_catalog_failed_${res.status}`);
    return toLive(await res.json(), now());
  }

  async function refresh(env: SupabaseEnv, tenantId: string) {
    try {
      const value = await load(env, tenantId);
      last.set(tenantId, { value, at: now() });
      return value;
    } catch (err) {
      console.error(
        "[panel-catalog]",
        err instanceof Error ? err.message : "unknown_error",
      );
      const prev = last.get(tenantId);
      if (prev && now() - prev.at < staleMs) {
        return { ...prev.value, source: "stale" as const };
      }
      throw err;
    }
  }

  return {
    async get(env: SupabaseEnv, tenantId: string): Promise<LiveCatalog> {
      const hit = last.get(tenantId);
      if (hit && now() - hit.at < ttlMs) return hit.value;
      let p = inflight.get(tenantId);
      if (!p) {
        p = refresh(env, tenantId).finally(() => inflight.delete(tenantId));
        inflight.set(tenantId, p);
      }
      return p;
    },
  };
}
