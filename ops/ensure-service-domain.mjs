#!/usr/bin/env node
/**
 * Pone el dominio propio de un servicio de la agencia (panel o web pública) en su proyecto de Pages:
 * crea el CNAME en la zona de Cloudflare y añade el dominio al proyecto. Es idempotente: se puede
 * repetir hasta que el certificado quede activo.
 *
 * Uso: node --env-file=.env.local ops/ensure-service-domain.mjs <proyecto>
 *   (proyectos: panel-negocios, mimbri-web; ver `ops/lib/service-domain.mjs`)
 *
 * Lee del entorno (los tokens nunca se imprimen):
 *   CLOUDFLARE_API_TOKEN     token con permiso de Pages
 *   CLOUDFLARE_DNS_TOKEN     token con permiso de DNS de la zona mimbri.com
 *   CLOUDFLARE_ACCOUNT_ID    cuenta de Cloudflare
 *
 * Sale con código 1 y `::error::<mensaje>` si algo falla.
 */
import { ensureCustomDomain } from "./lib/custom-domain.mjs";
import { serviceDomainFor } from "./lib/service-domain.mjs";

const pagesToken = (process.env.CLOUDFLARE_API_TOKEN ?? "").trim();
const dnsToken = (process.env.CLOUDFLARE_DNS_TOKEN ?? "").trim();
const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID ?? "").trim();

try {
  const { project, domains } = serviceDomainFor((process.argv[2] ?? "").trim());
  if (!pagesToken) throw new Error("Falta CLOUDFLARE_API_TOKEN");
  if (!dnsToken) throw new Error("Falta CLOUDFLARE_DNS_TOKEN");
  if (!accountId) throw new Error("Falta CLOUDFLARE_ACCOUNT_ID");

  for (const domain of domains) {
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
        `::warning::El certificado de ${domain} aún no está activo; repite el comando en unos minutos`,
      );
    }
  }
} catch (err) {
  const message = err instanceof Error ? err.message : "Error desconocido";
  console.log(`::error::${message}`);
  process.exit(1);
}
