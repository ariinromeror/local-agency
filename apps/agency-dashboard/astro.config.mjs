// @ts-check
import { defineConfig } from "astro/config";

/** Agency command center → Cloudflare Pages `crm-agencia` (static). */
export default defineConfig({
  output: "static",
  vite: {
    server: {
      allowedHosts: [".trycloudflare.com", "localhost", "127.0.0.1"],
    },
  },
});
