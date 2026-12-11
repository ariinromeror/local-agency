import type { AgencyApiEnv } from "./env.js";
import { supabaseFetch } from "./supabase.js";

/** Cuánto vive una respuesta en memoria del Worker: el peso cambia despacio y cuesta 2 consultas. */
export const USAGE_CACHE_MS = 60_000;
/** Desde este porcentaje del límite del plan, el CRM avisa. */
const WARN_RATIO = 0.8;
const MB = 1024 * 1024;
/** Páginas de 1000 claves al listar R2; más que esto es un bucket fuera de lo previsto. */
const MAX_LIST_ROUNDS = 200;

type TenantUsage = {
  tenant_id: string;
  products: number;
  photos: number;
  photo_mb: number;
  data_mb: number;
};

type ProjectUsage = {
  db_mb: number;
  storage_mb: number;
  db_limit_mb: number | null;
  storage_limit_mb: number | null;
  /** Bytes de R2 (todas las carpetas) en MB; null si no se pudo leer. */
  media_mb: number | null;
  media_limit_mb: number | null;
  warn: boolean;
};

export type UsageView = { tenants: TenantUsage[]; project: ProjectUsage };

type TenantUsageRow = {
  tenant_id: string;
  products: number;
  photos: number;
  photo_bytes: number | string;
  data_bytes: number | string;
};

type ProjectUsageRow = {
  db_bytes: number | string;
  storage_bytes: number | string;
};

/** Bytes → MB con un decimal. */
export function bytesToMb(bytes: number): number {
  return Math.round((bytes / MB) * 10) / 10;
}

/** `true` desde el 80 % del límite; sin límite nunca avisa. */
export function isNearLimit(used: number, limit: number | null): boolean {
  if (limit === null) return false;
  return used >= limit * WARN_RATIO;
}

function parseLimit(raw: string | undefined): number | null {
  if (raw === undefined) return null;
  const n = Number(raw.trim());
  return Number.isFinite(n) && n > 0 ? n : null;
}

async function rpc<T>(env: AgencyApiEnv, name: string): Promise<T> {
  const res = await supabaseFetch(env, `/rest/v1/rpc/${name}`, {
    method: "POST",
    body: "{}",
  });
  if (!res.ok) {
    // El cuerpo no se copia al error: solo el estado.
    throw new Error(`usage failed (${res.status}): ${name}`);
  }
  return (await res.json()) as T;
}

/** Lo que R2 guarda por carpeta de negocio (la primera parte de cada clave) y en total. */
type MediaBytes = { byTenant: Map<string, number>; total: number };

/**
 * Suma los bytes de R2 recorriendo el bucket con cursor. Si falla devuelve null: el peso de
 * Supabase se muestra igual, solo sin la parte de R2. Sin el binding `MEDIA` tampoco hay dato.
 */
async function loadMediaBytes(env: AgencyApiEnv): Promise<MediaBytes | null> {
  const bucket = env.MEDIA;
  if (!bucket) return null;
  const byTenant = new Map<string, number>();
  let total = 0;
  try {
    let cursor: string | undefined;
    for (let round = 0; round < MAX_LIST_ROUNDS; round++) {
      const page = await bucket.list(
        cursor === undefined ? { limit: 1000 } : { limit: 1000, cursor },
      );
      for (const o of page.objects) {
        const tenant = o.key.split("/")[0] ?? "";
        byTenant.set(tenant, (byTenant.get(tenant) ?? 0) + o.size);
        total += o.size;
      }
      if (!page.truncated) return { byTenant, total };
      cursor = page.cursor;
    }
    throw new Error("too many pages");
  } catch {
    console.error("[agency-api]", "usage_r2_failed");
    return null;
  }
}

async function loadUsage(env: AgencyApiEnv): Promise<UsageView> {
  const [rows, project, media] = await Promise.all([
    rpc<TenantUsageRow[]>(env, "agency_tenant_usage"),
    rpc<ProjectUsageRow>(env, "agency_project_usage"),
    loadMediaBytes(env),
  ]);
  const dbMb = bytesToMb(Number(project.db_bytes));
  const storageMb = bytesToMb(Number(project.storage_bytes));
  const dbLimit = parseLimit(env.SUPABASE_PLAN_DB_MB);
  const storageLimit = parseLimit(env.SUPABASE_PLAN_STORAGE_MB);
  return {
    tenants: rows.map((r) => ({
      tenant_id: r.tenant_id,
      products: Number(r.products),
      photos: Number(r.photos),
      photo_mb: bytesToMb(
        Number(r.photo_bytes) + (media?.byTenant.get(r.tenant_id) ?? 0),
      ),
      data_mb: bytesToMb(Number(r.data_bytes)),
    })),
    project: {
      db_mb: dbMb,
      storage_mb: storageMb,
      db_limit_mb: dbLimit,
      storage_limit_mb: storageLimit,
      media_mb: media ? bytesToMb(media.total) : null,
      media_limit_mb: parseLimit(env.MEDIA_PLAN_MB),
      // El aviso es de Supabase; R2 muestra su propio porcentaje en su línea.
      warn: isNearLimit(dbMb, dbLimit) || isNearLimit(storageMb, storageLimit),
    },
  };
}

/** Lector con caché de 60 s por instancia del Worker (como `createStoreLookup` de order-worker). */
export function createUsageReader(
  now: () => number = () => Date.now(),
): (env: AgencyApiEnv) => Promise<UsageView> {
  let cached: { view: UsageView; expiresAt: number } | null = null;
  return async (env) => {
    const t = now();
    if (cached && t < cached.expiresAt) return cached.view;
    const view = await loadUsage(env);
    cached = { view, expiresAt: t + USAGE_CACHE_MS };
    return view;
  };
}
