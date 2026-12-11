#!/usr/bin/env node
/**
 * Pasa las fotos de Supabase Storage de un negocio de PRUEBA a R2 (paso 41).
 *
 *   node --env-file=.env.local ops/migrate-photos-to-r2.mjs --tenant <código> [--dry-run | --apply | --verify | --rollback]
 *
 * Sin modo = --dry-run (solo muestra el plan). --apply baja cada foto, hace las tres versiones
 * (400, 800 y 1600 px, WebP, sin agrandar), las sube a R2 con URL firmada y cambia la dirección en
 * el catálogo (replace_catalog_photo). Guarda el mapa viejo → nuevo en ops/.migration-map-<código>.json
 * (ignorado por git). No borra nada de Supabase. Nunca imprime llaves ni la conexión.
 *
 * Paso 42 (limpieza):
 *   --cleanup-legacy --tenant <código>            lista los originales de Supabase ya verificados en R2
 *   --cleanup-legacy --delete --tenant <código>   los borra de Supabase Storage (solo con permiso)
 *   --verify-no-legacy                            solo lee: ¿queda alguna foto en Supabase en algún negocio?
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import sharp from "sharp";
import { presignPut } from "../packages/core/src/r2-sign.ts";
import {
  PHOTO_WIDTHS,
  variantUrl,
} from "../packages/core/src/photo-variants.ts";
import {
  checkPhotoResponse,
  parseArgs,
  runMigration,
  runVerifyNoLegacy,
} from "./lib/photo-migration.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BUCKET = "mimbri-media";
const MEDIA_BASE = "https://media.mimbri.com";
const CACHE = "public, max-age=31536000, immutable";
/** Topes por versión (los mismos que el navegador y las API). */
const MAX_BYTES = { 400: 60 * 1024, 800: 180 * 1024, 1600: 450 * 1024 };

function env(name) {
  const value = (process.env[name] ?? "").trim();
  if (!value) throw new Error(`Falta ${name} en .env.local`);
  return value;
}

function safe(err) {
  const msg = err instanceof Error ? err.message : String(err);
  return msg
    .replace(/postgres(ql)?:\/\/\S+/gi, "[redacted]")
    .replace(/X-Amz-\w+=[^&\s]+/g, "X-Amz-…")
    .slice(0, 300);
}

async function makeVariant(source, width) {
  let quality = 82;
  for (;;) {
    const buf = await sharp(source)
      .rotate()
      .resize({ width, height: width, fit: "inside", withoutEnlargement: true })
      .webp({ quality })
      .toBuffer();
    if (buf.length <= MAX_BYTES[width] || quality <= 40) return buf;
    quality -= 10;
  }
}

async function main() {
  const { tenant, mode, delete: del } = parseArgs(process.argv.slice(2));
  const supabaseUrl = env("SUPABASE_URL").replace(/\/+$/, "");
  const mapFile = join(ROOT, "ops", `.migration-map-${tenant}.json`);
  const client = new pg.Client({ connectionString: env("SUPABASE_DB_URL") });
  await client.connect();

  if (mode === "verify-no-legacy") {
    try {
      const out = await runVerifyNoLegacy({
        deps: {
          baseUrl: supabaseUrl,
          listAllPhotoRows: async () => {
            const items = await client.query(
              "select t.slug as tenant, c.image_urls from public.catalog_items c join public.tenants t on t.id = c.tenant_id",
            );
            const covers = await client.query(
              "select slug as tenant, store_settings ->> 'portada_url' as url from public.tenants",
            );
            return [
              ...items.rows.map((r) => ({
                tenant: r.tenant,
                imageUrls: r.image_urls ?? [],
              })),
              ...covers.rows
                .filter((r) => r.url)
                .map((r) => ({ tenant: r.tenant, imageUrls: [r.url] })),
            ];
          },
          log: (line) => console.log(line),
        },
      });
      console.log("✓ verify-no-legacy:", JSON.stringify(out));
    } finally {
      await client.end();
    }
    return;
  }

  const deps = {
    baseUrl: supabaseUrl,
    getTenant: async (slug) => {
      const { rows } = await client.query(
        "select id from public.tenants where slug = $1",
        [slug],
      );
      if (rows.length !== 1) throw new Error(`No existe el negocio «${slug}»`);
      return { id: rows[0].id };
    },
    listPhotoRows: async (tenantId) => {
      const items = await client.query(
        "select sku, image_urls from public.catalog_items where tenant_id = $1",
        [tenantId],
      );
      const cover = await client.query(
        "select store_settings ->> 'portada_url' as url from public.tenants where id = $1",
        [tenantId],
      );
      const rows = items.rows.map((r) => ({
        sku: r.sku,
        imageUrls: r.image_urls ?? [],
      }));
      if (cover.rows[0]?.url)
        rows.push({ sku: "(portada)", imageUrls: [cover.rows[0].url] });
      return rows;
    },
    readMap: async () =>
      existsSync(mapFile) ? JSON.parse(readFileSync(mapFile, "utf8")) : {},
    writeMap: async (map) =>
      writeFileSync(mapFile, JSON.stringify(map, null, 2)),
    processPhoto: async ({ old, stem, tenantId }) => {
      const res = await fetch(old);
      if (!res.ok) throw new Error(`No se pudo bajar una foto (${res.status})`);
      const source = Buffer.from(await res.arrayBuffer());
      const files = [];
      for (const width of PHOTO_WIDTHS) {
        files.push({ width, buf: await makeVariant(source, width) });
      }
      for (const { width, buf } of files) {
        const key = `${tenantId}/${stem}-${width}.webp`;
        const url = await presignPut({
          accountId: env("R2_ACCOUNT_ID"),
          accessKeyId: env("R2_ACCESS_KEY_ID"),
          secretAccessKey: env("R2_SECRET_ACCESS_KEY"),
          bucket: BUCKET,
          key,
          contentType: "image/webp",
          contentLength: buf.length,
          cacheControl: CACHE,
          now: new Date(),
          expiresSeconds: 900,
        });
        const put = await fetch(url, {
          method: "PUT",
          headers: { "content-type": "image/webp", "cache-control": CACHE },
          body: buf,
        });
        if (!put.ok) throw new Error(`R2 rechazó la subida (${put.status})`);
      }
      return `${MEDIA_BASE}/${tenantId}/${stem}-800.webp`;
    },
    replace: async (tenantId, from, to) => {
      await client.query("begin");
      try {
        await client.query(
          "select set_config('request.jwt.claim.role', 'service_role', true)",
        );
        const { rows } = await client.query(
          "select public.replace_catalog_photo($1, $2, $3) as n",
          [tenantId, from, to],
        );
        await client.query("commit");
        return rows[0].n;
      } catch (err) {
        await client.query("rollback");
        throw err;
      }
    },
    verifyUrl: async (url800) => {
      const problems = [];
      for (const width of PHOTO_WIDTHS) {
        const url = variantUrl(url800, width);
        if (!url) return ["dirección que no es de R2"];
        const res = await fetch(url);
        const found = checkPhotoResponse({
          status: res.status,
          contentType: res.headers.get("content-type"),
          cacheControl: res.headers.get("cache-control"),
        });
        problems.push(...found.map((p) => `${width}px ${p}`));
        if (found.length === 0) {
          const meta = await sharp(
            Buffer.from(await res.arrayBuffer()),
          ).metadata();
          if (Math.max(meta.width ?? 0, meta.height ?? 0) > width) {
            problems.push(`${width}px mide ${meta.width}×${meta.height}`);
          }
        }
      }
      return problems;
    },
    deleteLegacy: async (paths) => {
      const res = await fetch(
        `${supabaseUrl}/storage/v1/object/catalog-photos`,
        {
          method: "DELETE",
          headers: {
            apikey: env("SUPABASE_SERVICE_ROLE_KEY"),
            authorization: `Bearer ${env("SUPABASE_SERVICE_ROLE_KEY")}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ prefixes: paths }),
        },
      );
      if (!res.ok) throw new Error(`Supabase Storage no borró (${res.status})`);
      const done = await res.json();
      return Array.isArray(done) ? done.length : 0;
    },
    log: (line) => console.log(line),
  };

  try {
    const out = await runMigration({ tenant, mode, delete: del, deps });
    console.log(`✓ ${tenant} (${mode}):`, JSON.stringify(out));
    if (mode === "verify" && out.problems > 0) process.exitCode = 1;
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error(`✗ ${safe(err)}`);
  process.exit(1);
});
