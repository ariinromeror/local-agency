import { defineConfig } from "vite";

/** Kept in sync with astro.config.mjs vite.server (Astro may not load this file alone). */
export default defineConfig({
  server: {
    allowedHosts: [".trycloudflare.com", "localhost", "127.0.0.1"],
  },
});
