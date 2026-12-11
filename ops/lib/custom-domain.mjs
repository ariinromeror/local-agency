/**
 * Dominio propio de una tienda: `<código>.mimbri.com`. Crea el CNAME en la zona de Cloudflare y
 * añade el dominio al proyecto de Pages (API de Cloudflare, sin `wrangler`).
 *
 * Los tokens viajan en la cabecera `Authorization`: ningún error puede llevarlos. Los fallos de red
 * se resumen en una frase fija y las respuestas de Cloudflare no se copian a los mensajes.
 */

const STORE_DOMAIN = "mimbri.com";
const API = "https://api.cloudflare.com/client/v4";

/** Estados con los que Cloudflare da el dominio por perdido: seguir esperando no sirve. */
const FAILED_STATES = new Set(["blocked", "deactivated", "error"]);

/** Nombres que una tienda no puede ocupar en mimbri.com (correo, web de la agencia, servicios). */
const RESERVED_LABELS = new Set([
  "www",
  "mail",
  "smtp",
  "imap",
  "pop",
  "ftp",
  "api",
  "crm",
  "panel",
  "admin",
  "app",
  "mx",
  "ns1",
  "ns2",
  "send",
  "rsend",
  "autodiscover",
  "webmail",
]);

/**
 * El dominio propio que corresponde a la dirección pública de una tienda.
 * Sin dirección o en `<proyecto>.pages.dev` no hay dominio propio (`null`); en
 * `<proyecto>.mimbri.com` es ese dominio; cualquier otra dirección es un error.
 *
 * @param {string} project
 * @param {string | undefined} siteUrl
 * @returns {string | null}
 */
export function customDomainFor(project, siteUrl) {
  if (!siteUrl) return null;
  if (siteUrl === `https://${project}.pages.dev`) return null;
  if (siteUrl === `https://${project}.${STORE_DOMAIN}`) {
    if (RESERVED_LABELS.has(project)) {
      throw new Error(`El nombre ${project} está reservado en ${STORE_DOMAIN}`);
    }
    return `${project}.${STORE_DOMAIN}`;
  }
  throw new Error("La dirección de la tienda no corresponde al proyecto");
}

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
function httpError(status) {
  return new Error(`Cloudflare respondió con error (HTTP ${status})`);
}

/**
 * @param {Response} res
 * @returns {Promise<{ result?: unknown }>}
 */
async function readJson(res) {
  try {
    return await res.json();
  } catch {
    return {};
  }
}

/** @param {unknown} value */
function sameTarget(value, /** @type {string} */ target) {
  return (
    typeof value === "string" &&
    value.toLowerCase().replace(/\.$/, "") === target
  );
}

/**
 * @param {{
 *   accountId: string;
 *   pagesToken: string;
 *   dnsToken: string;
 *   project: string;
 *   domain: string;
 *   pollMs?: number;
 *   maxPolls?: number;
 *   sleep?: (ms: number) => Promise<void>;
 * }} args
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<{ dnsCreated: boolean; domainAdded: boolean; status: "active" | "pending" }>}
 */
export async function ensureCustomDomain(args, fetchImpl = fetch) {
  const {
    accountId,
    pagesToken,
    dnsToken,
    project,
    domain,
    pollMs = 5000,
    maxPolls = 30,
    sleep = (/** @type {number} */ ms) =>
      new Promise((resolve) => setTimeout(resolve, ms)),
  } = args;
  const target = `${project}.pages.dev`;

  // 1. La zona de mimbri.com (solo el token de DNS).
  const zoneRes = await call(
    fetchImpl,
    dnsToken,
    `${API}/zones?name=${STORE_DOMAIN}`,
  );
  if (!zoneRes.ok) throw httpError(zoneRes.status);
  const zones = (await readJson(zoneRes)).result;
  const zoneId = Array.isArray(zones) ? zones[0]?.id : undefined;
  if (typeof zoneId !== "string") {
    throw new Error(`No encuentro la zona ${STORE_DOMAIN} en Cloudflare`);
  }

  /** Lo que hay en el DNS con el nombre del dominio: nada, justo nuestro CNAME, o algo ajeno. */
  async function dnsState() {
    const res = await call(
      fetchImpl,
      dnsToken,
      `${API}/zones/${zoneId}/dns_records?name=${domain}`,
    );
    if (!res.ok) throw httpError(res.status);
    const found = (await readJson(res)).result;
    const existing = Array.isArray(found) ? found : [];
    if (existing.length === 0) return "none";
    const [only] = existing;
    return existing.length === 1 &&
      only?.type === "CNAME" &&
      sameTarget(only?.content, target)
      ? "ours"
      : "foreign";
  }
  const foreign = () =>
    new Error(
      `Ya existe un registro DNS en ${domain} que apunta a otro destino; no lo toco`,
    );

  // 2. Antes de escribir nada: si el nombre ya es de otra cosa, se para aquí.
  const before = await dnsState();
  if (before === "foreign") throw foreign();

  // 3. El dominio en el proyecto de Pages (se añade si falta).
  const base = `${API}/accounts/${accountId}/pages/projects/${project}/domains`;
  let domainAdded = false;
  let res = await call(fetchImpl, pagesToken, `${base}/${domain}`);
  if (res.status === 404) {
    const add = await call(fetchImpl, pagesToken, base, {
      method: "POST",
      body: { name: domain },
    });
    if (!add.ok) throw httpError(add.status);
    domainAdded = true;
    res = null;
  } else if (!res.ok) {
    throw httpError(res.status);
  }

  // 4. El CNAME: Cloudflare puede haberlo creado al añadir el dominio, así que se vuelve a mirar.
  let dnsCreated = false;
  if (before === "none") {
    const after = await dnsState();
    if (after === "foreign") throw foreign();
    if (after === "none") {
      const make = await call(
        fetchImpl,
        dnsToken,
        `${API}/zones/${zoneId}/dns_records`,
        {
          method: "POST",
          body: {
            type: "CNAME",
            name: domain,
            content: target,
            proxied: true,
            ttl: 1,
          },
        },
      );
      if (!make.ok) throw httpError(make.status);
      dnsCreated = true;
    }
  }

  // 5. Espera a que el dominio esté activo.
  let reads = 0;
  while (reads < maxPolls) {
    const current =
      res ?? (await call(fetchImpl, pagesToken, `${base}/${domain}`));
    res = null;
    reads += 1;
    let status = "pending";
    if (current.status !== 404) {
      if (!current.ok) throw httpError(current.status);
      const result = (await readJson(current)).result;
      status =
        /** @type {{ status?: string } | undefined} */ (result)?.status ??
        "pending";
    }
    if (status === "active") return { dnsCreated, domainAdded, status };
    if (FAILED_STATES.has(status)) {
      throw new Error(
        `El dominio ${domain} quedó en estado ${status}; revísalo en Cloudflare (Workers & Pages → ${project} → Custom domains)`,
      );
    }
    if (reads < maxPolls) await sleep(pollMs);
  }
  return { dnsCreated, domainAdded, status: "pending" };
}

/**
 * Quita el dominio propio de una tienda que se borra: el dominio del proyecto de Pages y el CNAME
 * de la zona. Repetible: lo que ya no existe cuenta como hecho. Solo toca el dominio exacto
 * `<proyecto>.mimbri.com` y, en el DNS, solo el CNAME que apunta a `<proyecto>.pages.dev`: otra
 * dirección, el dominio raíz o un registro ajeno con ese mismo nombre se quedan como están.
 *
 * @param {{
 *   accountId: string;
 *   pagesToken: string;
 *   dnsToken: string;
 *   project: string;
 *   domain: string;
 * }} args
 * @param {typeof fetch} [fetchImpl]
 * @returns {Promise<{ dnsRemoved: boolean; domainRemoved: boolean }>}
 */
export async function removeCustomDomain(args, fetchImpl = fetch) {
  const { accountId, pagesToken, dnsToken, project, domain } = args;
  if (domain !== `${project}.${STORE_DOMAIN}`) {
    throw new Error("La dirección de la tienda no corresponde al proyecto");
  }
  const target = `${project}.pages.dev`;

  const zoneRes = await call(
    fetchImpl,
    dnsToken,
    `${API}/zones?name=${STORE_DOMAIN}`,
  );
  if (!zoneRes.ok) throw httpError(zoneRes.status);
  const zones = (await readJson(zoneRes)).result;
  const zoneId = Array.isArray(zones) ? zones[0]?.id : undefined;
  if (typeof zoneId !== "string") {
    throw new Error(`No encuentro la zona ${STORE_DOMAIN} en Cloudflare`);
  }

  // 1. El dominio del proyecto de Pages (404 = ya no estaba).
  const gone = await call(
    fetchImpl,
    pagesToken,
    `${API}/accounts/${accountId}/pages/projects/${project}/domains/${domain}`,
    { method: "DELETE" },
  );
  if (!gone.ok && gone.status !== 404) throw httpError(gone.status);

  // 2. Solo nuestro CNAME (mismo nombre, tipo CNAME, apunta a <proyecto>.pages.dev).
  const listed = await call(
    fetchImpl,
    dnsToken,
    `${API}/zones/${zoneId}/dns_records?name=${domain}`,
  );
  if (!listed.ok) throw httpError(listed.status);
  const found = (await readJson(listed)).result;
  const ours = (Array.isArray(found) ? found : []).filter(
    (r) =>
      typeof r?.id === "string" &&
      r?.type === "CNAME" &&
      r?.name === domain &&
      sameTarget(r?.content, target),
  );
  for (const record of ours) {
    const del = await call(
      fetchImpl,
      dnsToken,
      `${API}/zones/${zoneId}/dns_records/${record.id}`,
      { method: "DELETE" },
    );
    if (!del.ok && del.status !== 404) throw httpError(del.status);
  }
  return { dnsRemoved: true, domainRemoved: true };
}
