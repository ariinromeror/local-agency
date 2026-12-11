import { describe, expect, it, vi } from "vitest";
import type { AgencyApiEnv } from "./env.js";
import {
  dispatchPublishWorkflow,
  dispatchUnpublishWorkflow,
  findPublishRun,
  parseStoreUrl,
  projectNameFromSiteUrl,
} from "./github-publish.js";

const env = {
  GITHUB_PUBLISH_TOKEN: "ghs_supersecrettoken",
  GITHUB_REPO: "acme/store",
} as AgencyApiEnv;

describe("projectNameFromSiteUrl", () => {
  it("accepts <código>.mimbri.com, with or without the trailing slash", () => {
    expect(projectNameFromSiteUrl("https://horno-del-barrio.mimbri.com")).toBe(
      "horno-del-barrio",
    );
    expect(projectNameFromSiteUrl("https://horno-del-barrio.mimbri.com/")).toBe(
      "horno-del-barrio",
    );
  });

  it.each([
    "https://a.b.mimbri.com",
    "http://x.mimbri.com",
    "https://x.mimbri.com/ruta",
    "https://mimbri.com",
    "https://x.mimbri.com.evil.com",
    "https://-x.mimbri.com",
  ])("rejects %s", (siteUrl) => {
    expect(projectNameFromSiteUrl(siteUrl)).toBeNull();
  });

  it("accepts pages.dev and mimbri.com only", () => {
    expect(projectNameFromSiteUrl("https://horno-del-barrio.pages.dev")).toBe(
      "horno-del-barrio",
    );
    expect(projectNameFromSiteUrl("https://horno-del-barrio.pages.dev/")).toBe(
      "horno-del-barrio",
    );
    expect(projectNameFromSiteUrl("https://tienda.com")).toBeNull();
    expect(projectNameFromSiteUrl("http://x1.pages.dev")).toBeNull();
    expect(projectNameFromSiteUrl(null)).toBeNull();
    expect(projectNameFromSiteUrl("https://a.b.pages.dev")).toBeNull();
    expect(projectNameFromSiteUrl("https://x.pages.dev/ruta")).toBeNull();
  });
});

describe("parseStoreUrl: proyectos de la plataforma", () => {
  it.each([
    "panel-negocios",
    "crm-agencia",
    "mimbri-web",
    "agency-landing",
    "vista-previa-tiendas",
  ])("rechaza %s como dirección de una tienda", (name) => {
    expect(parseStoreUrl(`https://${name}.pages.dev`)).toBeNull();
    expect(parseStoreUrl(`https://${name}.mimbri.com`)).toBeNull();
  });
});

describe("parseStoreUrl", () => {
  it("gives the project and the address without the trailing slash", () => {
    expect(parseStoreUrl("https://x1.mimbri.com/")).toEqual({
      project: "x1",
      url: "https://x1.mimbri.com",
    });
    expect(parseStoreUrl("https://x1.pages.dev")).toEqual({
      project: "x1",
      url: "https://x1.pages.dev",
    });
  });

  it("is null for anything else", () => {
    expect(parseStoreUrl(null)).toBeNull();
    expect(parseStoreUrl("https://tienda.com")).toBeNull();
    expect(parseStoreUrl("https://a.b.mimbri.com")).toBeNull();
  });
});

describe("dispatchPublishWorkflow", () => {
  const input = {
    publishId: "pid-1",
    project: "horno",
    tenantId: "t-1",
    themeId: "warm-bakery",
    siteUrl: "https://horno.mimbri.com",
  };

  it("posts the right request", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    await dispatchPublishWorkflow(
      env,
      input,
      fetchImpl as unknown as typeof fetch,
    );
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      "https://api.github.com/repos/acme/store/actions/workflows/publish-store.yml/dispatches",
    );
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer ghs_supersecrettoken");
    expect(headers.Accept).toBe("application/vnd.github+json");
    expect(headers["X-GitHub-Api-Version"]).toBe("2022-11-28");
    expect(headers["User-Agent"]).toBe("agency-api");
    expect(JSON.parse(String(init.body))).toEqual({
      ref: "main",
      inputs: {
        publish_id: "pid-1",
        project: "horno",
        tenant_id: "t-1",
        theme_id: "warm-bakery",
        site_url: "https://horno.mimbri.com",
      },
    });
  });

  it("sends look inputs only when they have a value", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    await dispatchPublishWorkflow(
      env,
      {
        ...input,
        look: { paletteId: "marfil-cafe", fontPairId: "", accentId: "salvia" },
      },
      fetchImpl as unknown as typeof fetch,
    );
    const init = (fetchImpl.mock.calls as unknown[][])[0]?.[1] as RequestInit;
    const inputs = JSON.parse(String(init.body)).inputs;
    expect(inputs.palette_id).toBe("marfil-cafe");
    expect(inputs.accent_id).toBe("salvia");
    expect(inputs).not.toHaveProperty("font_pair_id");
  });

  it("a panel business sends tenant_id and never a sheet_id (the workflow reads the catalog from the database)", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    await dispatchPublishWorkflow(
      env,
      {
        publishId: "pid-2",
        project: "boutique",
        themeId: "soft-beauty",
        tenantId: "t-panel",
        siteUrl: "https://boutique.pages.dev",
      },
      fetchImpl as unknown as typeof fetch,
    );
    const init = (fetchImpl.mock.calls as unknown[][])[0]?.[1] as RequestInit;
    expect(JSON.parse(String(init.body)).inputs).toEqual({
      publish_id: "pid-2",
      project: "boutique",
      tenant_id: "t-panel",
      theme_id: "soft-beauty",
      site_url: "https://boutique.pages.dev",
    });
  });

  it("uses GITHUB_PUBLISH_REF when set", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    await dispatchPublishWorkflow(
      { ...env, GITHUB_PUBLISH_REF: "release" },
      input,
      fetchImpl as unknown as typeof fetch,
    );
    const init = (fetchImpl.mock.calls as unknown[][])[0]?.[1] as RequestInit;
    expect(JSON.parse(String(init.body)).ref).toBe("release");
  });

  it("fails closed without config", async () => {
    const fetchImpl = vi.fn();
    const f = fetchImpl as unknown as typeof fetch;
    await expect(
      dispatchPublishWorkflow({ ...env, GITHUB_PUBLISH_TOKEN: "" }, input, f),
    ).rejects.toThrow("publish_not_configured");
    await expect(
      dispatchPublishWorkflow(
        { ...env, GITHUB_REPO: "no-es-un-repo" },
        input,
        f,
      ),
    ).rejects.toThrow("publish_not_configured");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("error message never contains the token", async () => {
    const fetchImpl = vi.fn(
      async () => new Response("bad ghs_supersecrettoken", { status: 403 }),
    );
    const err = await dispatchPublishWorkflow(
      env,
      input,
      fetchImpl as unknown as typeof fetch,
    ).catch((e: Error) => e);
    expect((err as Error).message).toBe("github_dispatch_failed_403");
    expect((err as Error).message).not.toContain("ghs_");
  });
});

describe("findPublishRun", () => {
  function runs(list: Record<string, unknown>[]) {
    return vi.fn(
      async () =>
        new Response(JSON.stringify({ workflow_runs: list }), { status: 200 }),
    );
  }
  const since = "2026-11-06T10:00:00.000Z";

  it("matches by publish id in display_title and maps states", async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ status: "queued" }, "queued"],
      [{ status: "waiting" }, "queued"],
      [{ status: "in_progress" }, "in_progress"],
      [{ status: "completed", conclusion: "success" }, "success"],
      [{ status: "completed", conclusion: "failure" }, "failure"],
      [{ status: "completed", conclusion: "cancelled" }, "failure"],
    ];
    for (const [state, expected] of cases) {
      const fetchImpl = runs([
        {
          display_title: "Publicar otro-id (x)",
          status: "completed",
          conclusion: "success",
          html_url: "https://gh/other",
        },
        {
          display_title: "Publicar pid-1 (horno)",
          html_url: "https://gh/run/1",
          ...state,
        },
      ]);
      const out = await findPublishRun(
        env,
        "pid-1",
        since,
        fetchImpl as unknown as typeof fetch,
      );
      expect(out).toEqual({ status: expected, run_url: "https://gh/run/1" });
    }
  });

  it("queries runs created since the click", async () => {
    const fetchImpl = runs([]);
    await findPublishRun(
      env,
      "pid-1",
      since,
      fetchImpl as unknown as typeof fetch,
    );
    const url = String((fetchImpl.mock.calls as unknown[][])[0]?.[0]);
    expect(url).toContain(
      "/repos/acme/store/actions/workflows/publish-store.yml/runs?event=workflow_dispatch&per_page=30&created=",
    );
    expect(url).toContain(encodeURIComponent(`>=${since}`));
  });

  it("returns null when nothing matches", async () => {
    const fetchImpl = runs([
      { display_title: "Publicar zzz (x)", status: "queued", html_url: "u" },
    ]);
    expect(
      await findPublishRun(
        env,
        "pid-1",
        since,
        fetchImpl as unknown as typeof fetch,
      ),
    ).toBeNull();
  });

  it("throws github_runs_failed_<status> on error", async () => {
    const fetchImpl = vi.fn(async () => new Response("x", { status: 401 }));
    await expect(
      findPublishRun(env, "pid-1", since, fetchImpl as unknown as typeof fetch),
    ).rejects.toThrow("github_runs_failed_401");
  });
});

describe("dispatchUnpublishWorkflow", () => {
  it("lanza unpublish-store.yml solo con el proyecto y la dirección", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));
    await dispatchUnpublishWorkflow(
      env,
      { project: "horno", siteUrl: "https://horno.mimbri.com" },
      fetchImpl as unknown as typeof fetch,
    );
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toBe(
      "https://api.github.com/repos/acme/store/actions/workflows/unpublish-store.yml/dispatches",
    );
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      ref: "main",
      inputs: { project: "horno", site_url: "https://horno.mimbri.com" },
    });
  });

  it("falla con el estado de GitHub si no responde 204", async () => {
    const fetchImpl = vi.fn(async () => new Response("no", { status: 404 }));
    await expect(
      dispatchUnpublishWorkflow(
        env,
        { project: "horno", siteUrl: "https://horno.mimbri.com" },
        fetchImpl as unknown as typeof fetch,
      ),
    ).rejects.toThrow("github_dispatch_failed_404");
  });
});
