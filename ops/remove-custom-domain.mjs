#!/usr/bin/env node
/**
 * Paso «Remove custom domain» de `unpublish-store.yml`: si la dirección de la tienda borrada es
 * `<proyecto>.mimbri.com`, quita ese dominio del proyecto de Pages y su CNAME de la zona de
 * Cloudflare. No toca el proyecto de Pages ni ningún otro registro. Repetible.
 *
 * Lee del entorno (los tokens nunca se imprimen):
 *   PROJECT                  nombre del proyecto de Pages
 *   SITE_URL                 dirección pública de la tienda (https://<proyecto>.mimbri.com)
 *   CLOUDFLARE_API_TOKEN     token con permiso de Pages
 *   CLOUDFLARE_DNS_TOKEN     token con permiso de DNS de la zona mimbri.com
 *   CLOUDFLARE_ACCOUNT_ID    cuenta de Cloudflare
 *
 * Sale con código 1 y `::error::<mensaje>` (anotación de GitHub Actions) si algo falla.
 */
import { customDomainFor, removeCustomDomain } from "./lib/custom-domain.mjs";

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
    console.log("Sin dominio propio: no hay nada que quitar");
  } else {
    if (!pagesToken) throw new Error("Falta CLOUDFLARE_API_TOKEN");
    if (!dnsToken) throw new Error("Falta CLOUDFLARE_DNS_TOKEN");
    if (!accountId) throw new Error("Falta CLOUDFLARE_ACCOUNT_ID");

    const { dnsRemoved, domainRemoved } = await removeCustomDomain({
      accountId,
      pagesToken,
      dnsToken,
      project,
      domain,
    });
    console.log(
      `Dominio ${domain}: CNAME ${dnsRemoved ? "quitado o ya no estaba" : "sin tocar"}, dominio ${domainRemoved ? "quitado del proyecto o ya no estaba" : "sin tocar"}`,
    );
  }
} catch (err) {
  const message = err instanceof Error ? err.message : "Error desconocido";
  console.log(`::error::${message}`);
  process.exit(1);
}
