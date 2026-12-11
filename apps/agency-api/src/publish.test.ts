import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeEnv, stubPublishStateTable } from "./fake-supabase.js";
import {
  RUN_NOT_FOUND_MS,
  RUN_STALE_MS,
  getPublishView,
  hasActiveProducts,
  publishSummary,
  refreshInFlightRuns,
  refreshRun,
  startPublish,
} from "./publish.js";
import {
  OWNER_PUBLISH_WINDOW_MS,
  emptyPublishState,
  type PublishRun,
} from "./publish-state.js";
import type { PublishMarks } from "./publish-marks.js";
import type { TenantListRow } from "./tenants.js";

afterEach(() => vi.unstubAllGlobals());

const T0 = Date.parse("2026-11-06T12:00:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

function tenant(over: Partial<TenantListRow> = {}): TenantListRow {
  return {
    id: "t1",
    slug: "boutique",
    site_url: "https://boutique.pages.dev",
    web_rebuild_enabled: true,
    telegram_ops_chat_id: "111",
    theme_id: null,
    ...over,
  } as TenantListRow;
}

function runOf(over: Partial<PublishRun> = {}): PublishRun {
  return {
    publish_id: "pid-1",
    status: "queued",
    started_at: iso(T0 - 60_000),
    finished_at: null,
    run_url: null,
    error: null,
    ...over,
  };
}

function github(status: number, body: unknown = {}) {
  return vi.fn(
    async () =>
      new Response(status === 204 ? null : JSON.stringify(body), { status }),
  ) as unknown as typeof fetch;
}

function ghRuns(list: Record<string, unknown>[]) {
  return github(200, { workflow_runs: list });
}

const noMarks: PublishMarks = {
  panel_changed_at: null,
  publish_started_at: null,
};

function base(over: Record<string, unknown> = {}) {
  return {
    now: () => T0,
    getTenant: async () => tenant(),
    newId: () => "pid-new",
    markProvisioned: vi.fn(async () => {}),
    readMarks: vi.fn(async () => noMarks),
    claimMark: vi.fn(async () => true),
    clearMark: vi.fn(async () => {}),
    hasActiveProducts: vi.fn(async () => true),
    ...over,
  };
}

describe("startPublish: bloqueos", () => {
  it("negocio pausado por pago: 422 y no llama a GitHub", async () => {
    stubPublishStateTable();
    const gh = github(204);
    await expect(
      startPublish(fakeEnv, "t1", {
        ...base({
          getTenant: async () => tenant({ web_rebuild_enabled: false }),
        }),
        fetchImpl: gh,
      }),
    ).rejects.toThrow("publish_blocked_billing");
    expect(gh).not.toHaveBeenCalled();
  });

  it("dirección que no es *.pages.dev ni *.mimbri.com: 422", async () => {
    stubPublishStateTable();
    await expect(
      startPublish(fakeEnv, "t1", {
        ...base({
          getTenant: async () => tenant({ site_url: "https://mitienda.com" }),
        }),
        fetchImpl: github(204),
      }),
    ).rejects.toThrow("publish_blocked_site_url");
  });

  it("sin Telegram conectado: 422 (hasta B9)", async () => {
    stubPublishStateTable();
    await expect(
      startPublish(fakeEnv, "t1", {
        ...base({
          getTenant: async () => tenant({ telegram_ops_chat_id: null }),
        }),
        fetchImpl: github(204),
      }),
    ).rejects.toThrow("publish_blocked_no_telegram");
  });

  it("negocio que no existe: tenant_not_found", async () => {
    stubPublishStateTable();
    await expect(
      startPublish(fakeEnv, "t1", { ...base({ getTenant: async () => null }) }),
    ).rejects.toThrow("tenant_not_found");
  });

  it("sin ningún producto activo: 422 publish_blocked_catalog_empty", async () => {
    stubPublishStateTable();
    const deps = base({ hasActiveProducts: vi.fn(async () => false) });
    await expect(
      startPublish(fakeEnv, "t1", { ...deps, fetchImpl: github(204) }),
    ).rejects.toThrow("publish_blocked_catalog_empty");
    expect(deps.claimMark).not.toHaveBeenCalled();
  });
});

describe("startPublish: lanzar", () => {
  it("reserva la marca y el turno, lanza con tenant_id y theme_id (sin sheet_id)", async () => {
    const { rows } = stubPublishStateTable();
    const gh = github(204);
    const deps = base();
    const view = await startPublish(fakeEnv, "t1", { ...deps, fetchImpl: gh });
    expect(view.status).toBe("publishing");
    expect(view.run?.status).toBe("queued");
    // la marca lleva el mismo instante que el run
    expect(deps.claimMark).toHaveBeenCalledWith(
      fakeEnv,
      "t1",
      iso(T0),
      iso(T0 - OWNER_PUBLISH_WINDOW_MS),
    );
    expect(rows.get("t1")?.run?.started_at).toBe(iso(T0));
    const init = (
      (gh as unknown as ReturnType<typeof vi.fn>).mock.calls as unknown[][]
    )[0]?.[1] as RequestInit;
    const inputs = (JSON.parse(String(init.body)) as { inputs: object })
      .inputs as Record<string, string>;
    expect(inputs["tenant_id"]).toBe("t1");
    expect(inputs["theme_id"]).toBeTruthy();
    expect(inputs).not.toHaveProperty("sheet_id");
    expect(inputs["publish_id"]).toBe("pid-new");
    // un estado nuevo no guarda nada del Sheet
    expect(JSON.stringify(rows.get("t1"))).not.toContain("snapshot");
  });

  it("lleva la elección de paleta, letras y acento solo si existe", async () => {
    const sent = async (over: Partial<TenantListRow>) => {
      stubPublishStateTable();
      const gh = github(204);
      await startPublish(fakeEnv, "t1", {
        ...base({ getTenant: async () => tenant(over) }),
        fetchImpl: gh,
      });
      const init = (
        (gh as unknown as ReturnType<typeof vi.fn>).mock.calls as unknown[][]
      )[0]?.[1] as RequestInit;
      return (JSON.parse(String(init.body)) as { inputs: object })
        .inputs as Record<string, string>;
    };
    const withLook = await sent({
      palette_id: "salvia",
      font_pair_id: "clasica",
      accent_override: "terracota",
    });
    expect(withLook["palette_id"]).toBe("salvia");
    expect(withLook["font_pair_id"]).toBe("clasica");
    expect(withLook["accent_id"]).toBe("terracota");
    const without = await sent({});
    expect(without).not.toHaveProperty("palette_id");
    expect(without).not.toHaveProperty("font_pair_id");
    expect(without).not.toHaveProperty("accent_id");
  });

  it("descarta valores guardados a mano que no están en la lista cerrada", async () => {
    stubPublishStateTable();
    const gh = github(204);
    await startPublish(fakeEnv, "t1", {
      ...base({
        getTenant: async () =>
          tenant({
            palette_id: "Salvia",
            font_pair_id: "a",
            accent_override: "x",
          }),
      }),
      fetchImpl: gh,
    });
    const init = (
      (gh as unknown as ReturnType<typeof vi.fn>).mock.calls as unknown[][]
    )[0]?.[1] as RequestInit;
    const inputs = (JSON.parse(String(init.body)) as { inputs: object })
      .inputs as Record<string, string>;
    expect(inputs).not.toHaveProperty("palette_id");
    expect(inputs).not.toHaveProperty("font_pair_id");
    expect(inputs).not.toHaveProperty("accent_id");
  });

  it.each([
    ["https://horno.mimbri.com/", "horno", "https://horno.mimbri.com"],
    ["https://horno.mimbri.com", "horno", "https://horno.mimbri.com"],
    ["https://horno.pages.dev", "horno", "https://horno.pages.dev"],
    ["https://horno.pages.dev/", "horno", "https://horno.pages.dev"],
  ])(
    "web guardada %s: lanza con project %s y site_url %s",
    async (saved, project, siteUrl) => {
      stubPublishStateTable();
      const gh = github(204);
      await startPublish(fakeEnv, "t1", {
        ...base({ getTenant: async () => tenant({ site_url: saved }) }),
        fetchImpl: gh,
      });
      const init = (
        (gh as unknown as ReturnType<typeof vi.fn>).mock.calls as unknown[][]
      )[0]?.[1] as RequestInit;
      const inputs = (JSON.parse(String(init.body)) as { inputs: object })
        .inputs as Record<string, string>;
      expect(inputs["project"]).toBe(project);
      expect(inputs["site_url"]).toBe(siteUrl);
    },
  );

  it("el dueño publicó hace menos de 3 minutos: 409 y no llama a GitHub", async () => {
    const { writes } = stubPublishStateTable();
    const gh = github(204);
    const deps = base({ claimMark: vi.fn(async () => false) });
    await expect(
      startPublish(fakeEnv, "t1", { ...deps, fetchImpl: gh }),
    ).rejects.toThrow("already_publishing");
    expect(gh).not.toHaveBeenCalled();
    expect(writes).toHaveLength(0);
  });

  it("un run reciente en curso: 409 sin tocar la marca", async () => {
    stubPublishStateTable({
      t1: { ...emptyPublishState(), run: runOf({ status: "in_progress" }) },
    });
    const deps = base();
    await expect(
      startPublish(fakeEnv, "t1", { ...deps, fetchImpl: github(204) }),
    ).rejects.toThrow("already_publishing");
    expect(deps.claimMark).not.toHaveBeenCalled();
  });

  it("un run en curso de más de 30 min se considera viejo", async () => {
    stubPublishStateTable({
      t1: {
        ...emptyPublishState(),
        run: runOf({
          status: "in_progress",
          started_at: iso(T0 - RUN_STALE_MS - 1000),
        }),
      },
    });
    const view = await startPublish(fakeEnv, "t1", {
      ...base(),
      fetchImpl: github(204),
    });
    expect(view.run?.publish_id).toBe("pid-new");
  });

  it("pierde la carrera por el turno: 409, borra su marca y no lanza", async () => {
    stubPublishStateTable({}, { claimOverride: false });
    const gh = github(204);
    const deps = base();
    await expect(
      startPublish(fakeEnv, "t1", { ...deps, fetchImpl: gh }),
    ).rejects.toThrow("already_publishing");
    expect(gh).not.toHaveBeenCalled();
    expect(deps.clearMark).toHaveBeenCalledWith(fakeEnv, "t1", iso(T0));
  });

  it("dos clics a la vez lanzan el workflow una sola vez", async () => {
    stubPublishStateTable();
    const gh = github(204);
    let taken = false;
    const claimMark = vi.fn(async () => {
      if (taken) return false;
      taken = true;
      return true;
    });
    const deps = { ...base({ claimMark }), fetchImpl: gh };
    const results = await Promise.allSettled([
      startPublish(fakeEnv, "t1", deps),
      startPublish(fakeEnv, "t1", deps),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(gh).toHaveBeenCalledTimes(1);
  });

  it("si GitHub falla: el run queda en failure (dispatch_failed), la marca se borra y se relanza el error", async () => {
    const { rows } = stubPublishStateTable();
    const deps = base();
    await expect(
      startPublish(fakeEnv, "t1", { ...deps, fetchImpl: github(500) }),
    ).rejects.toBeInstanceOf(Error);
    expect(rows.get("t1")?.run?.status).toBe("failure");
    expect(rows.get("t1")?.run?.error).toBe("dispatch_failed");
    expect(deps.clearMark).toHaveBeenCalledWith(fakeEnv, "t1", iso(T0));
  });
});

describe("hasActiveProducts", () => {
  it("consulta catalog_items activos del negocio", async () => {
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify([{ id: "p" }]), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    expect(await hasActiveProducts(fakeEnv, "t1")).toBe(true);
    const url = String((fetchMock.mock.calls as unknown[][])[0]?.[0]);
    expect(url).toContain("catalog_items?tenant_id=eq.t1");
    expect(url).toContain("active=eq.true");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("[]", { status: 200 })),
    );
    expect(await hasActiveProducts(fakeEnv, "t1")).toBe(false);
  });
});

describe("refreshRun", () => {
  it("éxito: guarda published_at, marca el alta y no lee ningún Sheet", async () => {
    const { rows } = stubPublishStateTable({
      t1: { ...emptyPublishState(), run: runOf({ status: "in_progress" }) },
    });
    const deps = base({
      fetchImpl: ghRuns([
        {
          display_title: "Publicar pid-1 (boutique)",
          status: "completed",
          conclusion: "success",
          html_url: "https://gh/run/1",
        },
      ]),
    });
    const s = await refreshRun(fakeEnv, "t1", deps);
    expect(s.run?.status).toBe("success");
    expect(s.run?.run_url).toBe("https://gh/run/1");
    expect(s.published_at).toBe(iso(T0));
    expect(rows.get("t1")?.published_at).toBe(iso(T0));
    expect(deps.markProvisioned).toHaveBeenCalledTimes(1);
  });

  it("marca failure cuando GitHub dice que falló", async () => {
    stubPublishStateTable({
      t1: { ...emptyPublishState(), run: runOf({ status: "in_progress" }) },
    });
    const s = await refreshRun(fakeEnv, "t1", {
      ...base(),
      fetchImpl: ghRuns([
        {
          display_title: "Publicar pid-1 (boutique)",
          status: "completed",
          conclusion: "failure",
          html_url: "https://gh/run/1",
        },
      ]),
    });
    expect(s.run?.status).toBe("failure");
    expect(s.run?.error).toBe("workflow_failed");
    expect(s.run?.finished_at).toBe(iso(T0));
  });

  it("marca timeout si el run tiene más de 30 min", async () => {
    stubPublishStateTable({
      t1: {
        ...emptyPublishState(),
        run: runOf({ started_at: iso(T0 - RUN_STALE_MS - 1000) }),
      },
    });
    const gh = ghRuns([]);
    const s = await refreshRun(fakeEnv, "t1", { ...base(), fetchImpl: gh });
    expect(s.run?.error).toBe("timeout");
    expect(gh).not.toHaveBeenCalled();
  });

  it("run_not_found solo pasado el período de gracia", async () => {
    stubPublishStateTable({
      t1: { ...emptyPublishState(), run: runOf() },
    });
    const early = await refreshRun(fakeEnv, "t1", {
      ...base(),
      fetchImpl: ghRuns([]),
    });
    expect(early.run?.status).toBe("queued");

    stubPublishStateTable({
      t1: {
        ...emptyPublishState(),
        run: runOf({ started_at: iso(T0 - RUN_NOT_FOUND_MS - 1000) }),
      },
    });
    const late = await refreshRun(fakeEnv, "t1", {
      ...base(),
      fetchImpl: ghRuns([]),
    });
    expect(late.run?.error).toBe("run_not_found");
  });

  it("si GitHub no responde, conserva el estado", async () => {
    stubPublishStateTable({
      t1: { ...emptyPublishState(), run: runOf({ status: "in_progress" }) },
    });
    const s = await refreshRun(fakeEnv, "t1", {
      ...base(),
      fetchImpl: github(500),
    });
    expect(s.run?.status).toBe("in_progress");
  });

  it("sin run en curso no escribe ni llama a GitHub", async () => {
    const { writes } = stubPublishStateTable({
      t1: { ...emptyPublishState(), published_at: iso(T0 - 1000) },
    });
    const gh = ghRuns([]);
    await refreshRun(fakeEnv, "t1", { ...base(), fetchImpl: gh });
    expect(gh).not.toHaveBeenCalled();
    expect(writes).toHaveLength(0);
  });
});

describe("vistas y resumen", () => {
  it("getPublishView refresca primero y calcula con las marcas", async () => {
    stubPublishStateTable({ t1: emptyPublishState() });
    const v = await getPublishView(fakeEnv, "t1", {
      ...base({
        readMarks: vi.fn(async () => ({
          panel_changed_at: "2026-11-06T11:00:00.000000+00:00",
          publish_started_at: "2026-11-06T10:00:00.000000+00:00",
        })),
      }),
      fetchImpl: ghRuns([]),
    });
    expect(v.status).toBe("pending");
    expect(Object.keys(v).sort()).toEqual(["published_at", "run", "status"]);
  });

  it("refreshInFlightRuns solo toca los negocios con run en curso", async () => {
    stubPublishStateTable({
      t1: { ...emptyPublishState(), run: runOf({ status: "in_progress" }) },
      t2: emptyPublishState(),
    });
    const gh = ghRuns([]);
    await refreshInFlightRuns(fakeEnv, { ...base(), fetchImpl: gh });
    expect(gh).toHaveBeenCalledTimes(1);
  });

  it("publishSummary: pending booleano y sin llamar a GitHub si no hay runs en curso", async () => {
    stubPublishStateTable({ t1: emptyPublishState(), t2: emptyPublishState() });
    const gh = ghRuns([]);
    const items = await publishSummary(fakeEnv, {
      ...base({
        listMarks: vi.fn(
          async () =>
            new Map<string, PublishMarks>([
              [
                "t1",
                {
                  panel_changed_at: "2026-11-06T11:00:00.000000+00:00",
                  publish_started_at: "2026-11-06T10:00:00.000000+00:00",
                },
              ],
              [
                "t2",
                {
                  panel_changed_at: null,
                  publish_started_at: "2026-11-06T10:00:00.000000+00:00",
                },
              ],
            ]),
        ),
      }),
      fetchImpl: gh,
    });
    expect(gh).not.toHaveBeenCalled();
    expect(items).toEqual([
      { tenant_id: "t1", pending: true, run_status: null },
      { tenant_id: "t2", pending: false, run_status: null },
    ]);
    expect(items[0]).not.toHaveProperty("pending_count");
  });

  it("publishSummary pone al día los runs en curso antes de responder", async () => {
    stubPublishStateTable({
      t1: { ...emptyPublishState(), run: runOf({ status: "in_progress" }) },
    });
    const gh = ghRuns([]);
    await publishSummary(fakeEnv, {
      ...base({ listMarks: vi.fn(async () => new Map()) }),
      fetchImpl: gh,
    });
    expect(gh).toHaveBeenCalledTimes(1);
  });
});
