/**
 * Migración de fotos de Supabase Storage a R2 (paso 41), solo para negocios de prueba.
 * Lógica pura y orquestación con dependencias inyectadas: la entrada/salida real (base de datos,
 * descarga, sharp, R2) vive en ops/migrate-photos-to-r2.mjs. Nunca borra nada de Supabase.
 */
import { createHash } from "node:crypto";

/** Lista cerrada: el script se niega con cualquier otro negocio. */
export const allowedTenants = Object.freeze([
  "carga-prueba",
  "boutique-aurora",
  "horno-del-barrio",
]);

const MODES = [
  "dry-run",
  "apply",
  "verify",
  "rollback",
  "cleanup-legacy",
  "verify-no-legacy",
];

/**
 * `--tenant <código> [--dry-run | --apply | --verify | --rollback | --cleanup-legacy [--delete]]`;
 * sin modo = dry-run. `--verify-no-legacy` solo lee y no necesita negocio.
 */
export function parseArgs(argv) {
  let tenant = "";
  let del = false;
  const modes = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--tenant") {
      tenant = argv[i + 1] ?? "";
      i += 1;
      if (tenant.startsWith("--")) tenant = "";
    } else if (arg === "--delete") {
      del = true;
    } else if (MODES.includes(arg.replace(/^--/, "")) && arg.startsWith("--")) {
      modes.push(arg.slice(2));
    } else {
      throw new Error(`Argumento desconocido: ${arg}`);
    }
  }
  if (modes.length > 1) throw new Error("Elige un solo modo");
  const mode = modes[0] ?? "dry-run";
  if (del && mode !== "cleanup-legacy") {
    throw new Error("--delete solo vale con --cleanup-legacy");
  }
  if (mode === "verify-no-legacy") return { tenant: "", mode };
  if (!tenant) throw new Error("Falta --tenant <código del negocio>");
  assertAllowed(tenant);
  return { tenant, mode, ...(del ? { delete: true } : {}) };
}

function assertAllowed(tenant) {
  if (!allowedTenants.includes(tenant)) {
    throw new Error(
      `«${tenant}» no está en la lista cerrada de negocios de prueba (${allowedTenants.join(", ")})`,
    );
  }
}

/** Nombre fijo por foto: repetir el script apunta al mismo archivo de R2. */
function stemFor(oldUrl) {
  return `m-${createHash("sha256").update(oldUrl).digest("hex").slice(0, 16)}`;
}

/** Fotos propias de Supabase del negocio, sin repetir y en orden de aparición. */
export function planMigration(rows, { baseUrl, tenantId }) {
  const prefix = `${baseUrl.replace(/\/+$/, "")}/storage/v1/object/public/catalog-photos/${tenantId}/`;
  const seen = new Set();
  const plan = [];
  for (const row of rows) {
    for (const url of row.imageUrls) {
      if (!url.startsWith(prefix) || seen.has(url)) continue;
      seen.add(url);
      plan.push({ old: url, stem: stemFor(url) });
    }
  }
  return plan;
}

/** Problemas de la respuesta pública de una foto nueva (vacío = bien). */
export function checkPhotoResponse({ status, contentType, cacheControl }) {
  const problems = [];
  if (status !== 200) problems.push(`respondió ${status}`);
  if (!/^image\/webp/.test(contentType ?? "")) {
    problems.push(
      `tipo ${contentType ?? "desconocido"} (se esperaba image/webp)`,
    );
  }
  if (!(cacheControl ?? "").includes("immutable")) {
    problems.push("sin caché immutable");
  }
  return problems;
}

/**
 * deps: baseUrl, getTenant(slug) → {id}, listPhotoRows(id), readMap(), writeMap(map),
 * processPhoto({old, stem, tenantId}) → url nueva de 800, replace(id, viejo, nuevo) → n,
 * verifyUrl(url) → problemas[], log(línea); solo para --cleanup-legacy: deleteLegacy(rutas) → n.
 */
export async function runMigration({ tenant, mode, delete: del, deps }) {
  assertAllowed(tenant);
  const { id: tenantId } = await deps.getTenant(tenant);

  if (mode === "dry-run" || mode === "apply") {
    const rows = await deps.listPhotoRows(tenantId);
    const plan = planMigration(rows, { baseUrl: deps.baseUrl, tenantId });
    if (mode === "dry-run") {
      for (const p of plan) deps.log(`  por migrar: ${p.old}`);
      deps.log(`Plan: ${plan.length} foto(s). No se escribió nada.`);
      return { planned: plan.length };
    }
    const map = await deps.readMap();
    let migrated = 0;
    for (const p of plan) {
      const newUrl =
        map[p.old] ?? (await deps.processPhoto({ ...p, tenantId }));
      await deps.replace(tenantId, p.old, newUrl);
      map[p.old] = newUrl;
      await deps.writeMap(map);
      migrated += 1;
      deps.log(`  migrada ${migrated}/${plan.length}`);
    }
    return { planned: plan.length, migrated };
  }

  const map = await deps.readMap();
  const entries = Object.entries(map);
  if (mode === "rollback") {
    let restored = 0;
    for (const [oldUrl, newUrl] of entries) {
      await deps.replace(tenantId, newUrl, oldUrl);
      restored += 1;
    }
    deps.log(`Se devolvieron ${restored} foto(s) a Supabase.`);
    return { restored };
  }

  if (mode === "verify") {
    let problems = 0;
    for (const [, newUrl] of entries) {
      const found = await deps.verifyUrl(newUrl);
      if (found.length > 0) {
        problems += 1;
        deps.log(`  ✗ ${newUrl}: ${found.join("; ")}`);
      }
    }
    deps.log(`Revisadas ${entries.length} foto(s), ${problems} con problemas.`);
    return { checked: entries.length, problems };
  }

  if (mode === "cleanup-legacy") return cleanupLegacy({ tenantId, del, deps });

  throw new Error(`Modo desconocido: ${mode}`);
}

/** Ruta dentro del bucket `catalog-photos` (`<negocio>/<archivo>`) de una foto vieja de Supabase. */
function legacyPath(oldUrl, baseUrl) {
  const prefix = `${baseUrl.replace(/\/+$/, "")}/storage/v1/object/public/catalog-photos/`;
  return oldUrl.startsWith(prefix) ? oldUrl.slice(prefix.length) : null;
}

/**
 * Borra de Supabase Storage SOLO los originales cuyo reemplazo en R2 se verificó (mapa + las 3
 * versiones). Se niega si falta el mapa, si algún reemplazo no verifica o si un producto todavía
 * usa un original. Sin `del` solo muestra la lista y el total.
 */
async function cleanupLegacy({ tenantId, del, deps }) {
  const map = await deps.readMap();
  const entries = Object.entries(map);
  if (entries.length === 0) {
    throw new Error("Falta el mapa de la migración: no se borra nada");
  }
  for (const [, newUrl] of entries) {
    const found = await deps.verifyUrl(newUrl);
    if (found.length > 0) {
      throw new Error(
        `Un reemplazo no verifica (${found.join("; ")}): no se borra nada`,
      );
    }
  }
  const inUse = new Set(
    (await deps.listPhotoRows(tenantId)).flatMap((r) => r.imageUrls),
  );
  const paths = [];
  for (const [oldUrl] of entries) {
    if (inUse.has(oldUrl)) {
      throw new Error(
        "Un producto todavía usa un original de Supabase: no se borra nada",
      );
    }
    const path = legacyPath(oldUrl, deps.baseUrl);
    if (path !== null && path.startsWith(`${tenantId}/`)) paths.push(path);
  }
  for (const path of paths) deps.log(`  se borraría: ${path}`);
  deps.log(`Total: ${paths.length} original(es) de Supabase.`);
  if (!del) {
    deps.log("No se borró nada (falta --delete).");
    return { candidates: paths.length, deleted: 0 };
  }
  const deleted = await deps.deleteLegacy(paths);
  deps.log(`Borrados de Supabase Storage: ${deleted}.`);
  return { candidates: paths.length, deleted };
}

/**
 * Solo lectura: cuenta, por negocio, las fotos que todavía viven en Supabase Storage. Si el total
 * es 0, Supabase se puede quitar del `img-src` de panel y CRM; si no, se queda.
 * deps: baseUrl, listAllPhotoRows() → [{ tenant, imageUrls }], log(línea).
 */
export async function runVerifyNoLegacy({ deps }) {
  const prefix = `${deps.baseUrl.replace(/\/+$/, "")}/storage/v1/object/public/catalog-photos/`;
  const counts = new Map();
  for (const row of await deps.listAllPhotoRows()) {
    const n = new Set(row.imageUrls.filter((u) => u.startsWith(prefix))).size;
    if (n > 0) counts.set(row.tenant, (counts.get(row.tenant) ?? 0) + n);
  }
  const tenants = [...counts].map(([tenant, count]) => ({ tenant, count }));
  const total = tenants.reduce((sum, t) => sum + t.count, 0);
  for (const t of tenants) deps.log(`  ${t.tenant}: ${t.count} foto(s)`);
  deps.log(
    total === 0
      ? "Ningún negocio tiene fotos en Supabase: se puede quitar del img-src."
      : `Quedan ${total} foto(s) en Supabase: Supabase se queda en el img-src.`,
  );
  return { total, tenants };
}
