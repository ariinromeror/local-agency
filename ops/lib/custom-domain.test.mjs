import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import {
  customDomainFor,
  ensureCustomDomain,
  removeCustomDomain,
} from "./custom-domain.mjs";

// Valores de relleno armados en tiempo de ejecución: ningún literal con forma de token real.
const PAGES_TOKEN = "p".repeat(40);
const DNS_TOKEN = "d".repeat(40);
const ACCOUNT = "a".repeat(32);
const ZONE = "z".repeat(32);
const PROJECT = "boutique-aurora";
const DOMAIN = "boutique-aurora.mimbri.com";

const CF = "https://api.cloudflare.com/client/v4";
const ZONES = `${CF}/zones?name=mimbri.com`;
const RECORDS = `${CF}/zones/${ZONE}/dns_records`;
const RECORDS_OF_DOMAIN = `${RECORDS}?name=${DOMAIN}`;
const DOMAINS = `${CF}/accounts/${ACCOUNT}/pages/projects/${PROJECT}/domains`;
const DOMAIN_ONE = `${DOMAINS}/${DOMAIN}`;

const ARGS = {
  accountId: ACCOUNT,
  pagesToken: PAGES_TOKEN,
  dnsToken: DNS_TOKEN,
  project: PROJECT,
  domain: DOMAIN,
  sleep: async () => {},
};

function reply(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const zone = () => reply(200, { success: true, result: [{ id: ZONE }] });
const records = (...list) => reply(200, { success: true, result: list });
const cname = (content = `${PROJECT}.pages.dev`) => ({
  type: "CNAME",
  name: DOMAIN,
  content,
});
const created = () => reply(200, { success: true, result: { id: "r1" } });
const domainStatus = (status) =>
  reply(200, { success: true, result: { name: DOMAIN, status } });
const noDomain = () => reply(404, { success: false, errors: [] });

/** Cloudflare falso: una respuesta por llamada, en orden, y apunta cada llamada. */
function fakeCloudflare(...responses) {
  const calls = [];
  const queue = [...responses];
  const fetchImpl = vi.fn(async (address, init) => {
    calls.push({ address: String(address), init });
    const next = queue.shift();
    if (!next) throw new Error("llamada inesperada");
    return next;
  });
  return { fetchImpl, calls };
}

const method = (call) => call.init.method ?? "GET";
const auth = (call) => call.init.headers.Authorization;

describe("customDomainFor", () => {
  it.each([
    ["sin dirección", undefined],
    ["dirección vacía", ""],
    ["la de pages.dev", "https://boutique-aurora.pages.dev"],
  ])("%s: la tienda no lleva dominio propio", (_label, siteUrl) => {
    expect(customDomainFor(PROJECT, siteUrl)).toBeNull();
  });

  it("la de mimbri.com: devuelve el dominio", () => {
    expect(customDomainFor(PROJECT, "https://boutique-aurora.mimbri.com")).toBe(
      DOMAIN,
    );
  });

  it.each([
    "www",
    "mail",
    "smtp",
    "api",
    "crm",
    "panel",
    "send",
    "rsend",
    "autodiscover",
  ])("%s es un nombre reservado de mimbri.com: lanza", (label) => {
    expect(() => customDomainFor(label, `https://${label}.mimbri.com`)).toThrow(
      `El nombre ${label} está reservado en mimbri.com`,
    );
  });

  it("un nombre reservado en pages.dev no lleva dominio propio y no molesta", () => {
    expect(customDomainFor("www", "https://www.pages.dev")).toBeNull();
  });

  it.each([
    "https://otra.mimbri.com",
    "https://boutique-aurora.mimbri.com/",
    "http://boutique-aurora.mimbri.com",
    "https://boutique-aurora.mimbri.com.evil.com",
    "https://boutique-aurora.example.com",
  ])("%s no es de este proyecto: lanza", (siteUrl) => {
    expect(() => customDomainFor(PROJECT, siteUrl)).toThrow(
      "La dirección de la tienda no corresponde al proyecto",
    );
  });
});

describe("ensureCustomDomain", () => {
  it("todo nuevo: añade el dominio, crea el CNAME que falta y espera a que esté activo", async () => {
    const { fetchImpl, calls } = fakeCloudflare(
      zone(),
      records(),
      noDomain(),
      created(),
      records(),
      created(),
      domainStatus("active"),
    );
    await expect(ensureCustomDomain(ARGS, fetchImpl)).resolves.toEqual({
      dnsCreated: true,
      domainAdded: true,
      status: "active",
    });
    expect(calls.map((c) => [method(c), c.address])).toEqual([
      ["GET", ZONES],
      ["GET", RECORDS_OF_DOMAIN],
      ["GET", DOMAIN_ONE],
      ["POST", DOMAINS],
      ["GET", RECORDS_OF_DOMAIN],
      ["POST", RECORDS],
      ["GET", DOMAIN_ONE],
    ]);
    expect(JSON.parse(calls[3].init.body)).toEqual({ name: DOMAIN });
    expect(JSON.parse(calls[5].init.body)).toEqual({
      type: "CNAME",
      name: DOMAIN,
      content: `${PROJECT}.pages.dev`,
      proxied: true,
      ttl: 1,
    });
    expect(calls.map(auth)).toEqual([
      `Bearer ${DNS_TOKEN}`,
      `Bearer ${DNS_TOKEN}`,
      `Bearer ${PAGES_TOKEN}`,
      `Bearer ${PAGES_TOKEN}`,
      `Bearer ${DNS_TOKEN}`,
      `Bearer ${DNS_TOKEN}`,
      `Bearer ${PAGES_TOKEN}`,
    ]);
  });

  it("Cloudflare ya creó el CNAME al añadir el dominio: no lo duplica", async () => {
    const { fetchImpl, calls } = fakeCloudflare(
      zone(),
      records(),
      noDomain(),
      created(),
      records(cname()),
      domainStatus("active"),
    );
    await expect(ensureCustomDomain(ARGS, fetchImpl)).resolves.toEqual({
      dnsCreated: false,
      domainAdded: true,
      status: "active",
    });
    expect(calls.filter((c) => c.address === RECORDS)).toHaveLength(0);
  });

  it("el dominio ya estaba en el proyecto pero falta el CNAME: lo crea", async () => {
    const { fetchImpl, calls } = fakeCloudflare(
      zone(),
      records(),
      domainStatus("pending"),
      records(),
      created(),
      domainStatus("active"),
    );
    await expect(ensureCustomDomain(ARGS, fetchImpl)).resolves.toEqual({
      dnsCreated: true,
      domainAdded: false,
      status: "active",
    });
    expect(calls.map((c) => [method(c), c.address])).toEqual([
      ["GET", ZONES],
      ["GET", RECORDS_OF_DOMAIN],
      ["GET", DOMAIN_ONE],
      ["GET", RECORDS_OF_DOMAIN],
      ["POST", RECORDS],
      ["GET", DOMAIN_ONE],
    ]);
  });

  it("aparece otro registro mientras tanto: lanza y no crea el CNAME", async () => {
    const { fetchImpl, calls } = fakeCloudflare(
      zone(),
      records(),
      noDomain(),
      created(),
      records(cname("send.forge.rmta.net")),
    );
    await expect(ensureCustomDomain(ARGS, fetchImpl)).rejects.toThrow(
      "otro destino",
    );
    expect(calls.filter((c) => c.address === RECORDS)).toHaveLength(0);
  });

  it("ya publicada antes: no crea nada y termina bien (idempotente)", async () => {
    const { fetchImpl, calls } = fakeCloudflare(
      zone(),
      records(cname()),
      domainStatus("active"),
    );
    await expect(ensureCustomDomain(ARGS, fetchImpl)).resolves.toEqual({
      dnsCreated: false,
      domainAdded: false,
      status: "active",
    });
    expect(calls.map(method)).toEqual(["GET", "GET", "GET"]);
  });

  it.each([
    ["un CNAME con otro destino", cname("send.forge.rmta.net")],
    [
      "un registro de otro tipo (TXT)",
      { type: "TXT", name: DOMAIN, content: "x" },
    ],
  ])("ya existe %s: lanza y no escribe nada", async (_label, record) => {
    const { fetchImpl, calls } = fakeCloudflare(zone(), records(record));
    const err = await ensureCustomDomain(ARGS, fetchImpl).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.message).toContain(DOMAIN);
    expect(err.message).toContain("otro destino");
    expect(calls.map(method)).toEqual(["GET", "GET"]);
  });

  it("zona que no existe: error claro", async () => {
    const { fetchImpl } = fakeCloudflare(
      reply(200, { success: true, result: [] }),
    );
    await expect(ensureCustomDomain(ARGS, fetchImpl)).rejects.toThrow(
      "No encuentro la zona mimbri.com",
    );
  });

  it("Cloudflare rechaza (403): error con el estado", async () => {
    const { fetchImpl } = fakeCloudflare(reply(403, { success: false }));
    await expect(ensureCustomDomain(ARGS, fetchImpl)).rejects.toThrow(
      "(HTTP 403)",
    );
  });

  it("ningún error lleva un token", async () => {
    const cases = [
      [reply(403, { errors: [{ message: DNS_TOKEN }] })],
      [zone(), records(cname("otro.example"))],
      [zone(), records(), reply(500, { errors: [{ message: DNS_TOKEN }] })],
      [
        zone(),
        records(),
        noDomain(),
        created(),
        records(),
        reply(500, { errors: [{ message: DNS_TOKEN }] }),
      ],
      [zone(), records(cname()), domainStatus("blocked")],
      [
        zone(),
        records(cname()),
        reply(403, { errors: [{ message: PAGES_TOKEN }] }),
      ],
    ];
    for (const responses of cases) {
      const { fetchImpl } = fakeCloudflare(...responses);
      const err = await ensureCustomDomain(ARGS, fetchImpl).catch((e) => e);
      expect(err).toBeInstanceOf(Error);
      expect(err.message).not.toContain(DNS_TOKEN);
      expect(err.message).not.toContain(PAGES_TOKEN);
    }
  });

  it("sin red: frase fija, sin el token de la cabecera", async () => {
    const failing = vi.fn(async () => {
      throw new Error(`fallo con ${DNS_TOKEN}`);
    });
    const err = await ensureCustomDomain(ARGS, failing).catch((e) => e);
    expect(err.message).toBe("No se pudo hablar con Cloudflare");
  });

  it("certificado aún pendiente tras todas las lecturas: devuelve pending, no lanza", async () => {
    const { fetchImpl, calls } = fakeCloudflare(
      zone(),
      records(cname()),
      domainStatus("pending"),
      domainStatus("pending"),
      domainStatus("pending"),
    );
    const sleep = vi.fn(async () => {});
    await expect(
      ensureCustomDomain({ ...ARGS, maxPolls: 3, sleep }, fetchImpl),
    ).resolves.toEqual({
      dnsCreated: false,
      domainAdded: false,
      status: "pending",
    });
    expect(calls.filter((c) => c.address === DOMAIN_ONE)).toHaveLength(3);
  });

  it("el dominio bloqueado o desactivado lanza", async () => {
    for (const status of ["blocked", "deactivated", "error"]) {
      const { fetchImpl } = fakeCloudflare(
        zone(),
        records(cname()),
        domainStatus(status),
      );
      await expect(ensureCustomDomain(ARGS, fetchImpl)).rejects.toThrow(
        `El dominio ${DOMAIN} quedó en estado ${status}`,
      );
    }
  });
});

describe("etiquetas reservadas", () => {
  it("la lista de agency-api es igual a la de ops", () => {
    const labels = (src, start) => {
      const from = src.indexOf(start);
      const block = src.slice(from, src.indexOf("]);", from));
      return [...block.matchAll(/"([a-z0-9]+)"/g)].map((m) => m[1]).sort();
    };
    const ops = readFileSync(
      new URL("./custom-domain.mjs", import.meta.url),
      "utf8",
    );
    const api = readFileSync(
      new URL("../../apps/agency-api/src/store-domain.ts", import.meta.url),
      "utf8",
    );
    const a = labels(ops, "const RESERVED_LABELS");
    expect(a.length).toBeGreaterThan(10);
    expect(labels(api, "RESERVED_STORE_LABELS")).toEqual(a);
  });
});

describe("removeCustomDomain", () => {
  const removed = () => reply(200, { success: true, result: { id: "x" } });
  const withId = (id, over = {}) => ({ id, ...cname(), ...over });
  const RECORD_ONE = `${RECORDS}/r1`;

  it("quita el dominio del proyecto y el CNAME, cada uno con su token", async () => {
    const { fetchImpl, calls } = fakeCloudflare(
      zone(),
      removed(),
      records(withId("r1")),
      removed(),
    );
    await expect(removeCustomDomain(ARGS, fetchImpl)).resolves.toEqual({
      dnsRemoved: true,
      domainRemoved: true,
    });
    expect(calls.map((c) => [method(c), c.address])).toEqual([
      ["GET", ZONES],
      ["DELETE", DOMAIN_ONE],
      ["GET", RECORDS_OF_DOMAIN],
      ["DELETE", RECORD_ONE],
    ]);
    expect(calls.map(auth)).toEqual([
      `Bearer ${DNS_TOKEN}`,
      `Bearer ${PAGES_TOKEN}`,
      `Bearer ${DNS_TOKEN}`,
      `Bearer ${DNS_TOKEN}`,
    ]);
  });

  it("repetirlo no falla: lo que ya no existe cuenta como hecho", async () => {
    const { fetchImpl, calls } = fakeCloudflare(zone(), noDomain(), records());
    await expect(removeCustomDomain(ARGS, fetchImpl)).resolves.toEqual({
      dnsRemoved: true,
      domainRemoved: true,
    });
    expect(calls.filter((c) => method(c) === "DELETE")).toHaveLength(1);
  });

  it("no toca otros registros: otra dirección, el dominio raíz ni uno ajeno en el mismo nombre", async () => {
    const { fetchImpl, calls } = fakeCloudflare(
      zone(),
      removed(),
      records(
        withId("otra", { name: "otra.mimbri.com" }),
        withId("raiz", { name: "mimbri.com" }),
        withId("ajeno", { content: "otro-destino.example.com" }),
        withId("tipoA", { type: "A", content: "203.0.113.5" }),
        withId("r1"),
      ),
      removed(),
    );
    await removeCustomDomain(ARGS, fetchImpl);
    const deletes = calls.filter((c) => method(c) === "DELETE");
    expect(deletes.map((c) => c.address)).toEqual([DOMAIN_ONE, RECORD_ONE]);
  });

  it.each([
    "boutique-aurora.example.com",
    "otra.mimbri.com",
    "mimbri.com",
    "*.mimbri.com",
    "boutique-aurora.mimbri.com.evil.com",
    "",
  ])("rechaza «%s» sin llamar a Cloudflare", async (domain) => {
    const { fetchImpl, calls } = fakeCloudflare();
    await expect(
      removeCustomDomain({ ...ARGS, domain }, fetchImpl),
    ).rejects.toThrow("La dirección de la tienda no corresponde al proyecto");
    expect(calls).toHaveLength(0);
  });

  it("si Pages falla (no es un «no existe») lanza y no toca el DNS", async () => {
    const { fetchImpl, calls } = fakeCloudflare(zone(), reply(500, {}));
    await expect(removeCustomDomain(ARGS, fetchImpl)).rejects.toThrow(
      "Cloudflare respondió con error (HTTP 500)",
    );
    expect(calls.filter((c) => c.address.includes("dns_records"))).toHaveLength(
      0,
    );
  });

  it("si el DNS no se deja borrar lanza", async () => {
    const { fetchImpl } = fakeCloudflare(
      zone(),
      removed(),
      records(withId("r1")),
      reply(403, {}),
    );
    await expect(removeCustomDomain(ARGS, fetchImpl)).rejects.toThrow(
      "Cloudflare respondió con error (HTTP 403)",
    );
  });

  it("un fallo de red no arrastra los tokens", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error(`boom ${PAGES_TOKEN} ${DNS_TOKEN}`);
    });
    const err = await removeCustomDomain(ARGS, fetchImpl).catch((e) => e);
    expect(err.message).toBe("No se pudo hablar con Cloudflare");
  });
});
