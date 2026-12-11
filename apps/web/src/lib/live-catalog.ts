/** Browser-side live catalog overlay (price/availability). Do not import store-catalog here. */

export type LiveCatalogPayload = {
  fetchedAt: string;
  source: "live" | "stale" | "snapshot";
  closedToday: boolean;
  products: { sku: string; precio: number; disponible: boolean }[];
};

const SOURCES = new Set(["live", "stale", "snapshot"]);

export function parseLiveCatalog(raw: unknown): LiveCatalogPayload | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.fetchedAt !== "string") return null;
  if (typeof r.source !== "string" || !SOURCES.has(r.source)) return null;
  if (typeof r.closedToday !== "boolean") return null;
  if (!Array.isArray(r.products)) return null;
  const products: LiveCatalogPayload["products"] = [];
  for (const p of r.products) {
    if (typeof p !== "object" || p === null) return null;
    const { sku, precio, disponible } = p as Record<string, unknown>;
    if (typeof sku !== "string" || sku === "") return null;
    if (typeof precio !== "number" || !Number.isFinite(precio) || precio < 0)
      return null;
    if (typeof disponible !== "boolean") return null;
    products.push({ sku, precio, disponible });
  }
  return {
    fetchedAt: r.fetchedAt,
    source: r.source as LiveCatalogPayload["source"],
    closedToday: r.closedToday,
    products,
  };
}

export async function fetchLiveCatalog(
  url: string,
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<LiveCatalogPayload | null> {
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 3000);
  try {
    const res = await fetchImpl(url, { signal: controller.signal });
    if (!res.ok) return null;
    return parseLiveCatalog(await res.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function applyOverlay(
  base: { sku: string; precio: number }[],
  live: LiveCatalogPayload | null,
): { sku: string; precio: number; disponible: boolean }[] {
  if (!live)
    return base.map((p) => ({
      sku: p.sku,
      precio: p.precio,
      disponible: true,
    }));
  const bySku = new Map(live.products.map((p) => [p.sku, p]));
  const authoritative = live.source !== "snapshot";
  return base.map((p) => {
    const l = bySku.get(p.sku);
    if (l) return { sku: p.sku, precio: l.precio, disponible: l.disponible };
    return { sku: p.sku, precio: p.precio, disponible: !authoritative };
  });
}

let loaded: LiveCatalogPayload | null = null;
let started = false;
const listeners: ((c: LiveCatalogPayload) => void)[] = [];

export function subscribeLiveCatalog(
  cb: (c: LiveCatalogPayload) => void,
): void {
  if (loaded) {
    cb(loaded);
    return;
  }
  listeners.push(cb);
  if (started) return;
  started = true;
  const url = import.meta.env.PUBLIC_CATALOG_URL;
  if (!url) return;
  void fetchLiveCatalog(url).then((c) => {
    if (!c) return;
    loaded = c;
    for (const l of listeners.splice(0)) l(c);
  });
}
