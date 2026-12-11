import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cartItemSchema } from "@local-saas-engine/core/order";
import { describe, expect, it } from "vitest";
import preview from "./data/preview-catalog.json";
import {
  PREVIEW_PUBLIC_ENV,
  applyPreviewEnv,
  isPreviewBuild,
} from "./data/preview-build";
import { mapStore } from "./lib/map-store";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../../..");
const CHECK = path.join(repoRoot, "ops/check-no-preview.mjs");

describe("isPreviewBuild", () => {
  it("solo con STORE_PREVIEW=1", () => {
    expect(isPreviewBuild({})).toBe(false);
    expect(isPreviewBuild({ STORE_PREVIEW: "0" })).toBe(false);
    expect(isPreviewBuild({ STORE_PREVIEW: "true" })).toBe(false);
    expect(isPreviewBuild({ STORE_PREVIEW: "1" })).toBe(true);
  });
});

describe("applyPreviewEnv: la vista previa no habla con servicios reales", () => {
  const machine = () => ({
    PUBLIC_ORDER_SUBMIT_URL: "http://127.0.0.1:8791/orders/telegram-ops",
    PUBLIC_CATALOG_URL: "https://worker.example.dev/catalog",
    PUBLIC_ANALYTICS_URL: "https://analytics.example.dev/page-views",
    PUBLIC_TURNSTILE_SITE_KEY: "0x4AAAAAAAexample",
    PUBLIC_SITE_URL: "https://tienda.example.dev",
    PUBLIC_BUSINESS_WA_NUMBER: "34600000000",
  });

  it("en la vista previa vacía pedidos, catálogo, analítica, Turnstile, dirección y WhatsApp", () => {
    const env: Record<string, string | undefined> = {
      ...machine(),
      STORE_PREVIEW: "1",
    };
    expect(applyPreviewEnv(env)).toBe(true);
    for (const key of Object.keys(machine())) expect(env[key]).toBe("");
    expect(env.PUBLIC_ORDER_CHANNEL).toBe("telegram_ops");
    expect(Object.keys(PREVIEW_PUBLIC_ENV)).toEqual(
      expect.arrayContaining(Object.keys(machine())),
    );
  });

  it("en una tienda real no toca nada", () => {
    const env: Record<string, string | undefined> = machine();
    expect(applyPreviewEnv(env)).toBe(false);
    expect(env).toEqual(machine());
  });

  it("astro.config.mjs lo aplica antes de leer el entorno y write-headers no lee .env.local", () => {
    const config = readFileSync(path.join(here, "../astro.config.mjs"), "utf8");
    expect(config).toMatch(/^applyPreviewEnv\(\);$/m);
    expect(config.indexOf("applyPreviewEnv();")).toBeLessThan(
      config.indexOf("export default defineConfig"),
    );
    const headers = readFileSync(
      path.join(here, "../scripts/write-headers.mjs"),
      "utf8",
    );
    expect(headers).toContain("const preview = applyPreviewEnv();");
    expect(headers).toContain("if (!preview) loadEnvLocal();");
    expect(headers.match(/loadEnvLocal\(\);/g)).toHaveLength(1);
  });
});

describe("BaseLayout: la vista previa solo se monta en su build", () => {
  const layout = readFileSync(
    path.join(here, "layouts/BaseLayout.astro"),
    "utf8",
  );

  it("<StorePreview> aparece una vez, dentro de isPreviewBuild()", () => {
    const uses = layout.match(/<StorePreview\b/g) ?? [];
    expect(uses).toHaveLength(1);
    expect(layout).toMatch(
      /\{\s*preview\s*\?\s*<StorePreview\s*\/>\s*:\s*null\s*\}/,
    );
    expect(layout).toMatch(/const preview = isPreviewBuild\(\);/);
  });

  it("la marca data-store-preview y noindex dependen de isPreviewBuild()", () => {
    expect(layout).toContain('data-store-preview={preview ? "" : undefined}');
    expect(layout).toMatch(/robots \?\? \(preview \? "noindex" : undefined\)/);
  });

  it("el catálogo elige el de ejemplo solo en la vista previa", () => {
    const catalog = readFileSync(
      path.join(here, "data/store-catalog.ts"),
      "utf8",
    );
    expect(catalog).toMatch(/isPreviewBuild\(\)\s*\?\s*preview\s*:\s*snapshot/);
  });
});

describe("astro.config.mjs: el script de la vista previa solo entra en su build", () => {
  const config = readFileSync(path.join(here, "../astro.config.mjs"), "utf8");

  it("añade store-preview-start.ts solo con STORE_PREVIEW=1", () => {
    expect(config).toMatch(
      /if \(process\.env\.STORE_PREVIEW === "1"\) \{\s*injectScript\("page", 'import "\/src\/lib\/store-preview-start\.ts";'\);/,
    );
  });

  it("ningún componente lo importa con un <script> (Astro lo empaquetaría siempre)", () => {
    const component = readFileSync(
      path.join(here, "components/StorePreview.astro"),
      "utf8",
    );
    expect(component).not.toMatch(/<script/);
  });
});

function runCheck(dir: string, ...flags: string[]) {
  return spawnSync(process.execPath, [CHECK, dir, ...flags], {
    encoding: "utf8",
  });
}

function tempDist(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), "check-no-preview-"));
  for (const [name, text] of Object.entries(files)) {
    const full = path.join(dir, name);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, text);
  }
  return dir;
}

describe("ops/check-no-preview.mjs", () => {
  const clean = tempDist({
    "index.html": '<html lang="es"><body>Tienda</body></html>',
    "_astro/a.js": "console.log(1)",
  });

  it("pasa sobre una tienda limpia", () => {
    expect(runCheck(clean).status).toBe(0);
  });

  it.each([
    ["index.html", "<html data-store-preview><body></body></html>"],
    ["catalogo/index.html", "<p>Vista previa · así se verá la tienda</p>"],
    ["_astro/x.js", "const u='https://vista-previa-tiendas.pages.dev'"],
  ])("falla si %s trae la vista previa", (name, text) => {
    const dir = tempDist({ [name]: text });
    const result = runCheck(dir);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(name);
  });

  it("con --expect exige la marca (build de la vista previa)", () => {
    expect(runCheck(clean, "--expect").status).toBe(1);
    const dir = tempDist({ "index.html": "<html data-store-preview></html>" });
    expect(runCheck(dir, "--expect").status).toBe(0);
  });

  it("falla si la carpeta no existe", () => {
    expect(runCheck(path.join(clean, "no-existe")).status).toBe(1);
  });
});

describe("preview-catalog.json: la tienda de ejemplo", () => {
  it("los datos de la tienda tienen la forma que da map-store", () => {
    expect(preview.store).toEqual(
      mapStore({
        nombre_negocio: "Tienda de ejemplo",
        mensaje_bienvenida: preview.store.tagline,
        horarios: "Lunes a sábado: 10:00 – 19:00",
        direccion: "Tu ciudad",
      }),
    );
    expect(preview.store.name).toBe("Tienda de ejemplo");
    expect(preview.store.addressLine).toBe("Tu ciudad");
    expect(typeof preview.fetchedAt).toBe("string");
    expect(typeof preview.source).toBe("string");
  });

  it("6 productos de ropa en USD, 2 con oferta, tallas S–L", () => {
    const products = preview.products;
    expect(products).toHaveLength(6);
    expect(new Set(products.map((p) => p.sku)).size).toBe(6);
    for (const p of products) {
      expect(cartItemSchema.parse({ sku: p.sku, qty: 1 }).sku).toBe(p.sku);
      expect(p.moneda).toBe("USD");
      expect(p.precio).toBeGreaterThan(0);
      expect(p.nombre.trim()).not.toBe("");
      expect(p.imagenAlt.trim()).not.toBe("");
      expect(p.opciones).toEqual(["S", "M", "L"]);
      expect(p.tallas).toEqual(["S", "M", "L"]);
      expect(p.colores).toEqual([]);
      expect(p.opcionesAgotadas).toEqual([]);
      expect(p.imagenes).toEqual([]);
      expect(p.fotosPorColor).toEqual({});
    }
    const onSale = products.filter((p) => "precioOferta" in p);
    expect(onSale).toHaveLength(2);
    for (const p of onSale)
      expect((p as { precioOferta: number }).precioOferta).toBeLessThan(
        p.precio,
      );
  });

  it("las fotos son dibujos SVG pequeños dentro del propio catálogo (nada en public/)", () => {
    for (const p of preview.products) {
      expect(p.imagenSrc.startsWith("data:image/svg+xml,")).toBe(true);
      const svg = decodeURIComponent(
        p.imagenSrc.slice("data:image/svg+xml,".length),
      );
      expect(svg.startsWith("<svg")).toBe(true);
      expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
      expect(svg).not.toMatch(/<script|on[a-z]+=|href=/i);
      expect(p.imagenSrc.length).toBeLessThan(2048);
    }
  });
});
