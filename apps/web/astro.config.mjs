// @ts-check
import { defineConfig } from "astro/config";
import { applyPreviewEnv } from "./src/data/preview-build.ts";

// Vista previa (STORE_PREVIEW=1): sin dirección de pedidos, catálogo en vivo, analítica,
// Turnstile ni dirección pública, aunque la máquina los tenga. Antes de que Astro lea el entorno.
applyPreviewEnv();

/**
 * Vista previa de la tienda dentro del CRM (`pnpm build:preview`, STORE_PREVIEW=1): añade su
 * script a cada página. Va aquí y no en un <script> de componente porque Astro empaqueta esos
 * aunque el componente no se pinte; así el build de una tienda real no lo trae
 * (ops/check-no-preview.mjs lo comprueba en el workflow de publicar).
 * @type {import("astro").AstroIntegration}
 */
const storePreview = {
  name: "store-preview",
  hooks: {
    "astro:config:setup": ({ injectScript }) => {
      if (process.env.STORE_PREVIEW === "1") {
        injectScript("page", 'import "/src/lib/store-preview-start.ts";');
      }
    },
  },
};

/** Static site for Cloudflare Pages (Fase 4). Tailwind via PostCSS (see postcss.config.mjs). */
export default defineConfig({
  output: "static",
  integrations: [storePreview],
  // La barra de desarrollo de Astro tapa la barra inferior de la tienda en el celular.
  devToolbar: { enabled: false },
  // Vite (not Astro top-level server) must allow Cloudflare quick-tunnel Host headers.
  vite: {
    // Never inline scripts into the HTML: the Content-Security-Policy has no 'unsafe-inline'
    // (audit S-05; see scripts/write-headers.mjs). Without this Astro/Vite inline the small ones.
    build: { assetsInlineLimit: 0 },
    server: {
      allowedHosts: [".trycloudflare.com", "localhost", "127.0.0.1"],
    },
  },
});
