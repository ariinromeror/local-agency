#!/usr/bin/env node
/**
 * Paso «Ensure custom domain» de `publish-store.yml`: si la dirección pública de la tienda es
 * `<proyecto>.mimbri.com`, crea el CNAME en la zona de Cloudflare y añade el dominio al proyecto
 * de Pages. Si la tienda sigue en `<proyecto>.pages.dev` (o no trae dirección), no hace nada.
 *
 * Lee del entorno (los tokens nunca se imprimen):
 *   PROJECT                  nombre del proyecto de Pages
 *   SITE_URL                 dirección pública de la tienda (vacía = <proyecto>.pages.dev)
 *   CLOUDFLARE_API_TOKEN     token con permiso de Pages
 *   CLOUDFLARE_DNS_TOKEN     token con permiso de DNS de la zona mimbri.com
 *   CLOUDFLARE_ACCOUNT_ID    cuenta de Cloudflare
 *
 * Sale con código 1 y `::error::<mensaje>` (anotación de GitHub Actions) si algo falla. Un
 * certificado que aún no está activo es solo un `::warning::`: la tienda ya se publica en pages.dev.
 */
import { customDomainFor, ensureCustomDomain } from "./lib/custom-domain.mjs";

const PROJECT_RE = /^[a-z0-9][a-z0-9-]{0,56}[a-z0-9]$/;
const project = (process.env.PROJECT ?? "").trim();
const siteUrl = (process.env.SITE_URL ?? "").trim();
const pagesToken = (process.env.CLOUDFLARE_API_TOKEN ?? "").trim();
const dnsToken = (process.env.CLOUDFLARE_DNS_TOKEN ?? "").trim();
const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID ?? "").trim();

try {
  if (!PROJECT_RE.test(project)) {
    throw new Error(
      "PROJECT no es un nombre válido de proyecto de Cloudflare Pages",
    );
  }
  const domain = customDomainFor(project, siteUrl);
  if (domain === null) {
    console.log("Sin dominio propio: la tienda sigue en pages.dev");
  } else {
    if (!pagesToken) throw new Error("Falta CLOUDFLARE_API_TOKEN");
    if (!dnsToken) throw new Error("Falta CLOUDFLARE_DNS_TOKEN");
    if (!accountId) throw new Error("Falta CLOUDFLARE_ACCOUNT_ID");

    const { dnsCreated, domainAdded, status } = await ensureCustomDomain({
      accountId,
      pagesToken,
      dnsToken,
      project,
      domain,
    });
    console.log(
      `Dominio ${domain}: CNAME ${dnsCreated ? "creado" : "ya estaba"}, dominio ${domainAdded ? "añadido al proyecto" : "ya estaba en el proyecto"}, estado ${status}`,
    );
    if (status !== "active") {
      console.log(
        `::warning::El certificado de ${domain} aún no está activo; la tienda ya se publica en ${project}.pages.dev y el dominio nuevo empezará a responder en unos minutos`,
      );
    }
  }
} catch (err) {
  const message = err instanceof Error ? err.message : "Error desconocido";
  console.log(`::error::${message}`);
  process.exit(1);
}
