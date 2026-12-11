/**
 * Asegura que existe el proyecto de Cloudflare Pages de una tienda, con la rama de producción
 * correcta, antes de desplegar. Usa la API de Cloudflare (la misma que `wrangler pages project
 * create`), así crear y leer el subdominio queda en un solo sitio probado.
 *
 * El token viaja en la cabecera `Authorization`: ningún error puede llevarlo. Los fallos de red se
 * resumen en una frase fija y las respuestas de Cloudflare no se copian a los mensajes.
 */

/**
 * Proyectos de la plataforma: una tienda nunca se despliega encima. La misma lista está en
 * packages/core/src/platform-projects.ts y en los dos workflows (la vigila pages-project.test.mjs).
 */
export const PLATFORM_PROJECTS = [
  "panel-negocios",
  "crm-agencia",
  "mimbri-web",
  "agency-landing",
  "vista-previa-tiendas",
];

/**
 * @param {typeof fetch} fetchImpl
 * @param {string} token
 * @param {string} address
 * @param {{ method?: string; body?: unknown }} [options]
 * @returns {Promise<Response>}
 */
async function call(fetchImpl, token, address, options = {}) {
  /** @type {Record<string, string>} */
  const headers = { Authorization: `Bearer ${token}` };
  /** @type {RequestInit} */
  const init = { method: options.method ?? "GET", headers };
  if (options.body !== undefined) {
    headers["content-type"] = "application/json";
    init.body = JSON.stringify(options.body);
  }
  try {
    return await fetchImpl(address, init);
  } catch {
    // Sin detalle: el error original podría arrastrar la cabecera con el token.
    throw new Error("No se pudo hablar con Cloudflare");
  }
}

/** @param {number} status */
function queryError(status) {
  return new Error(
    `No se pudo consultar el proyecto de Pages (HTTP ${status})`,
  );
}

/**
 * @param {{ accountId: string; token: string; project: string; branch: string }} args
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<{ created: boolean; subdomain: string }>}
 */
export async function ensurePagesProject(args, fetchImpl = fetch) {
  const { accountId, token, project, branch } = args;
  if (PLATFORM_PROJECTS.includes(project)) {
    throw new Error(
      `${project} es un proyecto de la plataforma, no una tienda: elige otro nombre`,
    );
  }
  const base = `https://api.cloudflare.com/client/v4/accounts/${accountId}/pages/projects`;
  const one = `${base}/${project}`;

  let created = false;
  let res = await call(fetchImpl, token, one);
  if (res.status === 404) {
    const make = await call(fetchImpl, token, base, {
      method: "POST",
      body: { name: project, production_branch: branch },
    });
    if (!make.ok) throw queryError(make.status);
    created = true;
    res = await call(fetchImpl, token, one);
  }
  if (!res.ok) throw queryError(res.status);

  /** @type {{ result?: { subdomain?: unknown; production_branch?: unknown } }} */
  let data = {};
  try {
    data = await res.json();
  } catch {
    // Cuerpo ilegible: abajo falla la comprobación del subdominio, sin copiar nada de la respuesta.
  }
  const subdomain = data.result?.subdomain;
  if (subdomain !== `${project}.pages.dev`) {
    throw new Error(
      `La dirección ${project}.pages.dev ya está ocupada; cambia la web de la tienda a otro nombre`,
    );
  }
  const current = data.result?.production_branch;
  if (current !== branch) {
    throw new Error(
      `El proyecto ${project} publica la rama ${String(current)}, no ${branch}: cámbiala en Cloudflare (Workers & Pages → ${project} → Settings → Branch control)`,
    );
  }
  return { created, subdomain };
}
