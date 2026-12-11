import { afterEach, describe, expect, it, vi } from "vitest";
import type { createAuth, OwnerContext } from "./auth.js";
import type { OwnerApiEnv } from "./env.js";
import { fakeFetch, jsonResponse, type FakeCall } from "./fake-fetch.js";
import { createHandler } from "./index.js";
import { publishStore } from "./publish.js";

const ORIGIN = "https://panel.example";
const env: OwnerApiEnv = {
  SUPABASE_URL: "https://proj.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "k".repeat(32),
  OWNER_PANEL_ORIGINS: ORIGIN,
  GITHUB_PUBLISH_TOKEN: "gh-token-value",
  GITHUB_REPO: "owner/repo",
  GITHUB_PUBLISH_REF: "main",
};
const T = "11111111-1111-4111-8111-111111111111";
const ctx: OwnerContext = {
  userId: "u1",
  email: "a@b.co",
  tenantId: T,
  tenantName: "Aurora",
  tenantSlug: "aurora",
  currency: "COP",
  timezone: "America/Bogota",
  readOnly: false,
};
const NOW = Date.parse("2026-11-11T12:00:00.000Z");

type Opts = {
  look?: Record<string, unknown>;
  theme?: string | null;
  site?: string | null;
  claim?: unknown[];
  github?: number;
};

/** Supabase + GitHub falsos. `claim` es lo que devuelve el PATCH que reclama la publicación. */
function world(o: Opts = {}) {
  const { fetchImpl, calls } = fakeFetch((call: FakeCall) => {
    const url = new URL(call.url);
    const method = call.init?.method ?? "GET";
    if (url.hostname === "api.github.com") {
      return new Response(null, { status: o.github ?? 204 });
    }
    if (url.pathname === "/rest/v1/tenants" && method === "GET") {
      // Como la base real: `theme_id` no es columna, vive en `branding` (pedirla da 400).
      if ((url.searchParams.get("select") ?? "").includes("theme_id")) {
        return jsonResponse({ code: "42703" }, 400);
      }
      const theme = o.theme === undefined ? "warm-bakery" : o.theme;
      return jsonResponse([
        {
          branding: {
            ...(theme === null ? {} : { theme_id: theme }),
            ...(o.look ?? {}),
          },
        },
      ]);
    }
    if (url.pathname === "/rest/v1/tenant_integrations") {
      const site =
        o.site === undefined ? "https://boutique-aurora.pages.dev" : o.site;
      return jsonResponse(
        site === null ? [] : [{ kind: "site", external_id: site }],
      );
    }
    if (url.pathname === "/rest/v1/tenants" && method === "PATCH") {
      const body = JSON.parse(String(call.init?.body)) as {
        publish_started_at: string | null;
      };
      return jsonResponse(
        body.publish_started_at === null ? [] : (o.claim ?? [{ id: T }]),
      );
    }
    return new Response("?", { status: 500 });
  });
  const github = () =>
    calls.filter((c) => new URL(c.url).hostname === "api.github.com");
  const patches = () =>
    calls.filter(
      (c) =>
        new URL(c.url).pathname === "/rest/v1/tenants" &&
        c.init?.method === "PATCH",
    );
  return { fetchImpl, calls, github, patches };
}

afterEach(() => vi.restoreAllMocks());

describe("publishStore", () => {
  it("lanza el workflow con el negocio, el tema y el proyecto, y responde started", async () => {
    const w = world();
    const out = await publishStore(env, ctx, w.fetchImpl, () => NOW);
    expect(out).toEqual({ status: "started" });
    expect(w.github()).toHaveLength(1);
    const gh = w.github()[0]!;
    expect(gh.url).toBe(
      "https://api.github.com/repos/owner/repo/actions/workflows/publish-store.yml/dispatches",
    );
    expect((gh.init?.headers as Record<string, string>)["Authorization"]).toBe(
      "Bearer gh-token-value",
    );
    const body = JSON.parse(String(gh.init?.body)) as {
      ref: string;
      inputs: Record<string, string>;
    };
    expect(body.ref).toBe("main");
    expect(body.inputs).toMatchObject({
      project: "boutique-aurora",
      tenant_id: T,
      theme_id: "warm-bakery",
      site_url: "https://boutique-aurora.pages.dev",
    });
    expect(body.inputs["publish_id"]).toMatch(/^[\w-]+$/);
    // sin tema guardado: el tema por defecto, como hace agency-api
    const w2 = world({ theme: null });
    await publishStore(env, ctx, w2.fetchImpl, () => NOW);
    expect(
      (
        JSON.parse(String(w2.github()[0]!.init?.body)) as {
          inputs: Record<string, string>;
        }
      ).inputs["theme_id"],
    ).toBe("apple-light");
  });

  it("lleva paleta, letras y acento guardados en branding, y nada si no hay", async () => {
    const inputsOf = async (look?: Record<string, unknown>) => {
      const w = world(look ? { look } : {});
      await publishStore(env, ctx, w.fetchImpl, () => NOW);
      return (
        JSON.parse(String(w.github()[0]!.init?.body)) as {
          inputs: Record<string, string>;
        }
      ).inputs;
    };
    const withLook = await inputsOf({
      palette_id: "marfil-cafe",
      font_pair_id: "clasica",
      accent_override: "salvia",
    });
    expect(withLook["palette_id"]).toBe("marfil-cafe");
    expect(withLook["font_pair_id"]).toBe("clasica");
    expect(withLook["accent_id"]).toBe("salvia");
    const none = await inputsOf();
    expect(none).not.toHaveProperty("palette_id");
    expect(none).not.toHaveProperty("font_pair_id");
    expect(none).not.toHaveProperty("accent_id");
    const junk = await inputsOf({ palette_id: 5, font_pair_id: "  " });
    expect(junk).not.toHaveProperty("palette_id");
    expect(junk).not.toHaveProperty("font_pair_id");
    const badFormat = await inputsOf({
      palette_id: "Salvia",
      font_pair_id: "a",
      accent_override: "con espacio",
    });
    expect(badFormat).not.toHaveProperty("palette_id");
    expect(badFormat).not.toHaveProperty("font_pair_id");
    expect(badFormat).not.toHaveProperty("accent_id");
  });

  it.each([
    [
      "https://boutique-aurora.mimbri.com",
      "https://boutique-aurora.mimbri.com",
    ],
    [
      "https://boutique-aurora.mimbri.com/",
      "https://boutique-aurora.mimbri.com",
    ],
    ["https://boutique-aurora.pages.dev/", "https://boutique-aurora.pages.dev"],
  ])(
    "web guardada %s: lanza con project boutique-aurora y site_url %s",
    async (saved, siteUrl) => {
      const w = world({ site: saved });
      await publishStore(env, ctx, w.fetchImpl, () => NOW);
      const body = JSON.parse(String(w.github()[0]!.init?.body)) as {
        inputs: Record<string, string>;
      };
      expect(body.inputs["project"]).toBe("boutique-aurora");
      expect(body.inputs["site_url"]).toBe(siteUrl);
    },
  );

  it("con una publicación en curso: 409 publish_in_progress y 0 llamadas a GitHub", async () => {
    const w = world({ claim: [] });
    await expect(
      publishStore(env, ctx, w.fetchImpl, () => NOW),
    ).rejects.toMatchObject({
      status: 409,
      code: "publish_in_progress",
    });
    expect(w.github()).toHaveLength(0);
  });

  it("reclama solo si no hay una publicación de hace menos de 3 minutos", async () => {
    const w = world();
    await publishStore(env, ctx, w.fetchImpl, () => NOW);
    const patch = w.patches()[0]!;
    const url = new URL(patch.url);
    expect(url.searchParams.get("id")).toBe(`eq.${T}`);
    const cutoff = new Date(NOW - 3 * 60_000).toISOString();
    expect(url.searchParams.get("or")).toBe(
      `(publish_started_at.is.null,publish_started_at.lt.${cutoff})`,
    );
    expect(JSON.parse(String(patch.init?.body))).toEqual({
      publish_started_at: new Date(NOW).toISOString(),
    });
  });

  it("si GitHub responde 500: 502 publish_failed y se borra la marca de «en curso»", async () => {
    const w = world({ github: 500 });
    await expect(
      publishStore(env, ctx, w.fetchImpl, () => NOW),
    ).rejects.toMatchObject({
      status: 502,
      code: "publish_failed",
    });
    const last = w.patches().at(-1)!;
    expect(JSON.parse(String(last.init?.body))).toEqual({
      publish_started_at: null,
    });
  });

  it("si GitHub no se alcanza: también 502 publish_failed y se borra la marca", async () => {
    const base = world();
    const failing = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).includes("api.github.com"))
        throw new Error("red caída");
      return base.fetchImpl(input, init);
    }) as typeof fetch;
    await expect(
      publishStore(env, ctx, failing, () => NOW),
    ).rejects.toMatchObject({
      status: 502,
      code: "publish_failed",
    });
    expect(base.patches().at(-1)?.init?.body).toBe(
      JSON.stringify({ publish_started_at: null }),
    );
  });

  it("solo lectura: 403 y nada se toca", async () => {
    const w = world();
    await expect(
      publishStore(env, { ...ctx, readOnly: true }, w.fetchImpl, () => NOW),
    ).rejects.toMatchObject({ status: 403, code: "tenant_read_only" });
    expect(w.calls).toHaveLength(0);
  });

  it("sin dirección válida guardada: 422 publish_not_ready", async () => {
    const w = world({ site: "https://tienda.example.com" });
    await expect(
      publishStore(env, ctx, w.fetchImpl, () => NOW),
    ).rejects.toMatchObject({
      status: 422,
      code: "publish_not_ready",
    });
    expect(w.github()).toHaveLength(0);
  });

  it("sin el token de GitHub o con un repo raro: 503 y nada sale", async () => {
    for (const bad of [
      { GITHUB_PUBLISH_TOKEN: "" },
      { GITHUB_REPO: "no es repo" },
    ]) {
      vi.spyOn(console, "error").mockImplementation(() => {});
      const w = world();
      await expect(
        publishStore({ ...env, ...bad }, ctx, w.fetchImpl, () => NOW),
      ).rejects.toMatchObject({ status: 503 });
      expect(w.github()).toHaveLength(0);
      expect(w.patches()).toHaveLength(0);
    }
  });

  it("el texto de error no deja ver el token de GitHub", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const w = world({ github: 401 });
    const err = await publishStore(env, ctx, w.fetchImpl, () => NOW).catch(
      (e: unknown) => e,
    );
    expect(JSON.stringify(err)).not.toContain("gh-token-value");
    expect(String((err as Error).message)).not.toContain("gh-token-value");
  });
});

describe("POST /publish", () => {
  type Auth = ReturnType<typeof createAuth>;
  const auth = (c: OwnerContext): Auth => ({ resolve: async () => c });
  const post = (body: string) =>
    new Request("https://owner.example/publish", {
      method: "POST",
      headers: { origin: ORIGIN },
      body,
    });

  it("responde 200 started con la sesión del dueño", async () => {
    const w = world();
    const handler = createHandler({
      auth: auth(ctx),
      fetchImpl: w.fetchImpl,
      now: () => NOW,
    });
    const res = await handler(post("{}"), env);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "started" });
  });

  it("un tenant_id en el cuerpo se ignora: se publica el de la sesión", async () => {
    const w = world();
    const handler = createHandler({
      auth: auth(ctx),
      fetchImpl: w.fetchImpl,
      now: () => NOW,
    });
    await handler(
      post(
        JSON.stringify({ tenant_id: "22222222-2222-4222-8222-222222222222" }),
      ),
      env,
    );
    expect(
      (
        JSON.parse(String(w.github()[0]!.init?.body)) as {
          inputs: Record<string, string>;
        }
      ).inputs["tenant_id"],
    ).toBe(T);
  });

  it("publish_in_progress sale como 409 con ese texto", async () => {
    const w = world({ claim: [] });
    const handler = createHandler({
      auth: auth(ctx),
      fetchImpl: w.fetchImpl,
      now: () => NOW,
    });
    const res = await handler(post("{}"), env);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: "publish_in_progress" });
  });
});
