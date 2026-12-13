// @ts-check
import { fileURLToPath } from "node:url";
import { defineConfig } from "astro/config";
import { loadEnv } from "vite";
import { assertPublicEnv } from "./src/lib/required-env.mjs";

/** El build falla si falta alguna variable pública (con `.env` o con el entorno). */
/** @type {import("astro").AstroIntegration} */
const requirePublicEnv = {
  name: "require-public-env",
  hooks: {
    "astro:config:setup": ({ command, config }) => {
      if (command !== "build") return;
      assertPublicEnv(
        loadEnv("production", fileURLToPath(config.root), "PUBLIC_"),
      );
    },
  },
};

/** Panel del dueño → Cloudflare Pages `panel-negocios` (estático). */
export default defineConfig({
  output: "static",
  // /platos.html se sirve como /platos: sin el reenvío a /platos/ (ahorra una vuelta por clic).
  build: { format: "file" },
  // Precarga la página siguiente al pasar el ratón; el menú la precarga al verse (móvil).
  prefetch: { prefetchAll: true, defaultStrategy: "hover" },
  integrations: [requirePublicEnv],
  vite: {
    server: {
      allowedHosts: ["localhost", "127.0.0.1"],
    },
  },
});
