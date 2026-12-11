#!/usr/bin/env node
/**
 * Comprobaciones de solo lectura del despliegue (las de `curl` de la lista manual).
 * No crea pedidos ni cambia datos: los POST llevan un cuerpo vacío y se esperan rechazados.
 *
 * Uso (valores públicos, no secretos):
 *   AGENCY_API_URL=https://agency-api.<cuenta>.workers.dev \
 *   ORDER_WORKER_URL=https://order-worker.<cuenta>.workers.dev \
 *   SITE_ORIGIN=https://horno-del-barrio.pages.dev \
 *   CRM_ORIGIN=https://crm-agencia.pages.dev \
 *   node ops/verify-deploy.mjs
 * Un grupo sin su URL se omite. Código de salida 1 si algo falla.
 */
import { runChecks } from "./lib/deploy-checks.mjs";

const config = {
  agencyApi: process.env.AGENCY_API_URL,
  orderWorker: process.env.ORDER_WORKER_URL,
  siteOrigin: process.env.SITE_ORIGIN,
  crmOrigin: process.env.CRM_ORIGIN,
};
if (!config.agencyApi && !config.orderWorker) {
  console.error(
    "Define AGENCY_API_URL y/o ORDER_WORKER_URL (ver el encabezado del script).",
  );
  process.exit(2);
}

const results = await runChecks(config, fetch);
for (const r of results) {
  console.log(
    `${r.passed ? "OK  " : "FAIL"} ${r.id} (${r.task}) ${r.name} — ${r.detail}`,
  );
}
const failed = results.filter((r) => !r.passed);
console.log(
  `\n${results.length - failed.length}/${results.length} comprobaciones correctas.`,
);
process.exit(failed.length > 0 ? 1 : 0);
