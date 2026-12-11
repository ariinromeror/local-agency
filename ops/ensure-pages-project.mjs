#!/usr/bin/env node
/**
 * Paso «Ensure Pages project» de `publish-store.yml`: crea el proyecto de Cloudflare Pages de la
 * tienda si falta y comprueba que su dirección y su rama de producción son las esperadas, para que
 * el despliegue no quede como vista previa sin avisar.
 *
 * Lee del entorno (el token nunca se imprime):
 *   PROJECT                  nombre del proyecto (<nombre>.pages.dev)
 *   BRANCH                   rama que lanzó la publicación (la de producción del proyecto)
 *   CLOUDFLARE_API_TOKEN     token con permiso de Pages
 *   CLOUDFLARE_ACCOUNT_ID    cuenta de Cloudflare
 *
 * Sale con código 1 y `::error::<mensaje>` (anotación de GitHub Actions) si algo falla.
 */
import { ensurePagesProject } from "./lib/pages-project.mjs";

const PROJECT_RE = /^[a-z0-9][a-z0-9-]{0,56}[a-z0-9]$/;
const project = (process.env.PROJECT ?? "").trim();
const branch = (process.env.BRANCH ?? "").trim();
const token = (process.env.CLOUDFLARE_API_TOKEN ?? "").trim();
const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID ?? "").trim();

try {
  if (!PROJECT_RE.test(project)) {
    throw new Error(
      "PROJECT no es un nombre válido de proyecto de Cloudflare Pages",
    );
  }
  if (!branch) throw new Error("Falta BRANCH");
  if (!token) throw new Error("Falta CLOUDFLARE_API_TOKEN");
  if (!accountId) throw new Error("Falta CLOUDFLARE_ACCOUNT_ID");

  const { created, subdomain } = await ensurePagesProject({
    accountId,
    token,
    project,
    branch,
  });
  console.log(
    `${created ? "Proyecto creado" : "Proyecto listo"}: ${subdomain}`,
  );
} catch (err) {
  const message = err instanceof Error ? err.message : "Error desconocido";
  console.log(`::error::${message}`);
  process.exit(1);
}
