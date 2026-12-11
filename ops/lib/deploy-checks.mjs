/**
 * Read-only checks of a DEPLOYED agency-api and order Worker (the curl checks of the manual list).
 * Nothing here can create an order or change data: every POST carries an empty `{}` body and is
 * expected to be rejected before any side effect. Pure: `fetchImpl` is injected so it is testable.
 *
 * runChecks(config, fetchImpl) -> [{ id, task, name, passed, detail }]
 *   config: { agencyApi?, orderWorker?, siteOrigin?, crmOrigin? }  (a group without its URL is skipped)
 */

const EVIL_ORIGIN = "https://origin-falso.invalid";

async function check(id, task, name, fn) {
  try {
    const { passed, detail } = await fn();
    return { id, task, name, passed, detail };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return { id, task, name, passed: false, detail: `error de red: ${reason}` };
  }
}

const join = (base, path) => `${base.replace(/\/$/, "")}${path}`;

/** 401 (our own check) or a redirect (3xx, e.g. to Cloudflare Access login) both mean "blocked". */
const isBlocked = (res) =>
  res.status === 401 || (res.status >= 300 && res.status < 400);

export async function runChecks(config, fetchImpl) {
  const out = [];
  const { agencyApi, orderWorker, siteOrigin, crmOrigin } = config;

  if (agencyApi) {
    out.push(
      await check(
        "A1",
        "T01",
        "agency-api: GET /tenants sin credenciales → 401 (o redirección a Cloudflare Access)",
        async () => {
          const res = await fetchImpl(join(agencyApi, "/tenants"), {
            redirect: "manual",
          });
          return {
            passed: isBlocked(res),
            detail: `HTTP ${res.status}`,
          };
        },
      ),
    );
    out.push(
      await check(
        "A2",
        "T01",
        "agency-api: GET /tenants con Origin del CRM pero sin credenciales → 401 (o redirección a Cloudflare Access)",
        async () => {
          const res = await fetchImpl(join(agencyApi, "/tenants"), {
            redirect: "manual",
            headers: {
              origin: crmOrigin ?? "https://crm-agencia.pages.dev",
            },
          });
          return {
            passed: isBlocked(res),
            detail: `HTTP ${res.status}`,
          };
        },
      ),
    );
  }

  if (orderWorker) {
    const orders = join(orderWorker, "/orders/telegram-ops");
    out.push(
      await check(
        "W1",
        "T44",
        "order-worker: GET /health devuelve solo { ok, service }",
        async () => {
          const res = await fetchImpl(join(orderWorker, "/health"));
          const text = await res.text();
          let body;
          try {
            body = JSON.parse(text);
          } catch {
            body = null;
          }
          const exact =
            res.status === 200 &&
            body !== null &&
            Object.keys(body).sort().join(",") === "ok,service" &&
            body.ok === true &&
            body.service === "order-worker";
          return {
            passed: exact,
            detail: `HTTP ${res.status} ${text.slice(0, 120)}`,
          };
        },
      ),
    );
    out.push(
      await check(
        "W2",
        "T05",
        "order-worker: pedido sin Origin → 403",
        async () => {
          const res = await fetchImpl(orders, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: "{}",
          });
          return { passed: res.status === 403, detail: `HTTP ${res.status}` };
        },
      ),
    );
    out.push(
      await check(
        "W3",
        "T06",
        "order-worker: pedido con Origin falso → 403",
        async () => {
          const res = await fetchImpl(orders, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              origin: EVIL_ORIGIN,
            },
            body: "{}",
          });
          return { passed: res.status === 403, detail: `HTTP ${res.status}` };
        },
      ),
    );
    const catalog = join(orderWorker, "/catalog");
    out.push(
      await check(
        "W8",
        "T05",
        "order-worker: GET /catalog sin Origin → 403",
        async () => {
          const res = await fetchImpl(catalog);
          return { passed: res.status === 403, detail: `HTTP ${res.status}` };
        },
      ),
    );
    if (siteOrigin) {
      out.push(
        await check(
          "W7",
          "T05",
          "order-worker: GET /catalog desde la tienda → 200 con CORS de la tienda",
          async () => {
            const res = await fetchImpl(catalog, {
              headers: { origin: siteOrigin },
            });
            const allow = res.headers.get("access-control-allow-origin");
            return {
              passed: res.status === 200 && allow === siteOrigin,
              detail: `HTTP ${res.status} allow-origin=${allow}`,
            };
          },
        ),
      );
      out.push(
        await check(
          "W4",
          "T05",
          "order-worker: CORS permite el Origin de la tienda",
          async () => {
            const res = await fetchImpl(orders, {
              method: "OPTIONS",
              headers: { origin: siteOrigin },
            });
            const allow = res.headers.get("access-control-allow-origin");
            return {
              passed: res.status === 204 && allow === siteOrigin,
              detail: `HTTP ${res.status} allow-origin=${allow}`,
            };
          },
        ),
      );
      out.push(
        await check(
          "W5",
          "T05",
          "order-worker: CORS NO permite un Origin ajeno",
          async () => {
            const res = await fetchImpl(orders, {
              method: "OPTIONS",
              headers: { origin: EVIL_ORIGIN },
            });
            const allow = res.headers.get("access-control-allow-origin");
            return {
              passed: allow !== EVIL_ORIGIN && allow !== "*",
              detail: `HTTP ${res.status} allow-origin=${allow}`,
            };
          },
        ),
      );
      out.push(
        await check(
          "W6",
          "T06",
          "order-worker: pedido vacío desde la tienda se rechaza (400 o 403, nunca 2xx)",
          async () => {
            const res = await fetchImpl(orders, {
              method: "POST",
              headers: {
                "content-type": "application/json",
                origin: siteOrigin,
              },
              body: "{}",
            });
            const text = await res.text();
            return {
              passed: res.status === 400 || res.status === 403,
              detail: `HTTP ${res.status} ${text.slice(0, 100)}`,
            };
          },
        ),
      );
    }
  }
  return out;
}
