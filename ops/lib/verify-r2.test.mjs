import { describe, expect, it } from "vitest";
import { checkR2 } from "./verify-r2.mjs";

const ACCOUNT = "a".repeat(32);
const ORIGINS = [
  "https://crm-agencia.pages.dev",
  "https://panel.mimbri.com",
  "https://panel-negocios.pages.dev",
];

/** fetch falso: `media` responde al GET público; `cors(origin)` al OPTIONS de R2. */
function fakeFetch({ media, cors }) {
  const calls = [];
  const fn = async (url, init = {}) => {
    calls.push({ url, init });
    if ((init.method ?? "GET") === "OPTIONS") {
      const origin = init.headers.Origin;
      return new Response(null, { status: 200, headers: cors(origin) });
    }
    return media();
  };
  fn.calls = calls;
  return fn;
}

const goodMedia = () =>
  new Response("ok", {
    status: 200,
    headers: { "cache-control": "public, max-age=31536000, immutable" },
  });
const goodCors = (origin) => ({
  "access-control-allow-origin": origin,
  "access-control-allow-methods": "PUT, GET, HEAD",
});

describe("checkR2", () => {
  it("todo bien: sin problemas", async () => {
    const f = fakeFetch({ media: goodMedia, cors: goodCors });
    expect(await checkR2({ accountId: ACCOUNT, fetch: f })).toEqual([]);
  });

  it("falla si el archivo de prueba no devuelve 200", async () => {
    const f = fakeFetch({
      media: () => new Response("x", { status: 404 }),
      cors: goodCors,
    });
    const problems = await checkR2({ accountId: ACCOUNT, fetch: f });
    expect(problems.join(" ")).toContain("media.mimbri.com");
    expect(problems.join(" ")).toContain("404");
  });

  it("falla si falta immutable en cache-control", async () => {
    const f = fakeFetch({
      media: () =>
        new Response("ok", {
          status: 200,
          headers: { "cache-control": "public, max-age=60" },
        }),
      cors: goodCors,
    });
    const problems = await checkR2({ accountId: ACCOUNT, fetch: f });
    expect(problems.join(" ")).toContain("immutable");
  });

  it("falla si un origen no recibe su Access-Control-Allow-Origin", async () => {
    const f = fakeFetch({
      media: goodMedia,
      cors: (origin) =>
        origin === "https://panel.mimbri.com" ? {} : goodCors(origin),
    });
    const problems = await checkR2({ accountId: ACCOUNT, fetch: f });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("https://panel.mimbri.com");
  });

  it("pide el OPTIONS de cada origen a la cuenta, con método y cabeceras", async () => {
    const f = fakeFetch({ media: goodMedia, cors: goodCors });
    await checkR2({ accountId: ACCOUNT, fetch: f });
    const options = f.calls.filter((c) => c.init.method === "OPTIONS");
    expect(options.map((c) => c.init.headers.Origin)).toEqual(ORIGINS);
    for (const c of options) {
      expect(c.url).toBe(
        `https://${ACCOUNT}.r2.cloudflarestorage.com/mimbri-media/_probe/prueba.txt`,
      );
      expect(c.init.headers["Access-Control-Request-Method"]).toBe("PUT");
      expect(c.init.headers["Access-Control-Request-Headers"]).toBe(
        "content-type,cache-control",
      );
    }
  });

  it("sin cuenta no hace ninguna llamada y lo dice", async () => {
    const f = fakeFetch({ media: goodMedia, cors: goodCors });
    const problems = await checkR2({ accountId: "", fetch: f });
    expect(problems.join(" ")).toContain("R2_ACCOUNT_ID");
    expect(f.calls).toHaveLength(0);
  });

  it("un fallo de red se cuenta como problema, sin tirar el script", async () => {
    const f = async () => {
      throw new Error("boom");
    };
    const problems = await checkR2({ accountId: ACCOUNT, fetch: f });
    expect(problems.length).toBeGreaterThan(0);
  });
});
