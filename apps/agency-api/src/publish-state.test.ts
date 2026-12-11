import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgencyApiEnv } from "./env.js";
import { fakeEnv } from "./fake-supabase.js";
import type { PublishMarks } from "./publish-marks.js";
import {
  claimPublishSlot,
  derivePublishStatus,
  emptyPublishState,
  listRunStatuses,
  readPublishState,
  toView,
  writePublishState,
  type PublishRun,
  type PublishState,
} from "./publish-state.js";

const env = {
  SUPABASE_URL: "https://x.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "k".repeat(30),
} as AgencyApiEnv;

function run(
  status: PublishRun["status"],
  startedAt = "2026-11-06T10:00:00.000Z",
): PublishRun {
  return {
    publish_id: "p1",
    status,
    started_at: startedAt,
    finished_at: null,
    run_url: null,
    error: null,
  };
}

const NOW = Date.parse("2026-11-06T12:00:00.000Z");
const OLD = "2026-11-06T09:00:00.000000+00:00";
const NEWER = "2026-11-06T09:30:00.000000+00:00";
const noMarks: PublishMarks = {
  panel_changed_at: null,
  publish_started_at: null,
};

afterEach(() => vi.unstubAllGlobals());

describe("derivePublishStatus (regla 4.1 del spec de B7)", () => {
  it("un run en curso es publishing", () => {
    const state = { ...emptyPublishState(), run: run("in_progress") };
    expect(derivePublishStatus(state, noMarks, NOW)).toBe("publishing");
    expect(
      derivePublishStatus(
        { ...emptyPublishState(), run: run("queued") },
        noMarks,
        NOW,
      ),
    ).toBe("publishing");
  });

  it("el dueño publicó hace menos de 3 minutos es publishing", () => {
    const marks = {
      panel_changed_at: null,
      publish_started_at: new Date(NOW - 2 * 60_000).toISOString(),
    };
    expect(derivePublishStatus(emptyPublishState(), marks, NOW)).toBe(
      "publishing",
    );
  });

  it("un run que falló es failed si nadie publicó después", () => {
    const state = { ...emptyPublishState(), run: run("failure") };
    const marks = { panel_changed_at: null, publish_started_at: OLD };
    expect(derivePublishStatus(state, marks, NOW)).toBe("failed");
    // la marca se borró al fallar el lanzamiento
    expect(derivePublishStatus(state, noMarks, NOW)).toBe("failed");
  });

  it("falló y luego el dueño publicó: ya no es failed", () => {
    const state = { ...emptyPublishState(), run: run("failure") };
    const marks = {
      panel_changed_at: null,
      publish_started_at: "2026-11-06T10:30:00.000000+00:00",
    };
    expect(derivePublishStatus(state, marks, NOW)).toBe("up_to_date");
  });

  it("sin marca de publicación es never_published", () => {
    expect(derivePublishStatus(emptyPublishState(), noMarks, NOW)).toBe(
      "never_published",
    );
  });

  it("un cambio posterior a la publicación es pending", () => {
    const marks = { panel_changed_at: NEWER, publish_started_at: OLD };
    expect(derivePublishStatus(emptyPublishState(), marks, NOW)).toBe(
      "pending",
    );
  });

  it("todo lo demás es up_to_date", () => {
    const marks = { panel_changed_at: OLD, publish_started_at: NEWER };
    expect(derivePublishStatus(emptyPublishState(), marks, NOW)).toBe(
      "up_to_date",
    );
    expect(
      derivePublishStatus(
        { ...emptyPublishState(), run: run("success") },
        marks,
        NOW,
      ),
    ).toBe("up_to_date");
  });
});

describe("toView", () => {
  it("expone estado, fecha y run, sin lista de cambios", () => {
    const state: PublishState = {
      ...emptyPublishState(),
      published_at: "2026-11-06T10:00:00.000Z",
      run: run("success"),
    };
    const view = toView(
      state,
      { panel_changed_at: null, publish_started_at: OLD },
      NOW,
    );
    expect(Object.keys(view).sort()).toEqual(["published_at", "run", "status"]);
    expect(view.status).toBe("up_to_date");
    expect(view.run?.publish_id).toBe("p1");
  });
});

describe("readPublishState", () => {
  it("returns empty state when no row", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("[]", { status: 200 })),
    );
    expect(await readPublishState(env, "t1")).toEqual(emptyPublishState());
  });

  it("lee un estado guardado nuevo", async () => {
    const stored: PublishState = {
      ...emptyPublishState(),
      published_at: "2026-11-06T10:00:00.000Z",
      run: run("success"),
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify([{ state: stored }]), { status: 200 }),
      ),
    );
    expect(await readPublishState(env, "t1")).toEqual(stored);
  });

  it("lee un estado viejo (published, pending, snapshot) sin fallar y lo descarta", async () => {
    const legacy = {
      version: 1,
      published: { config: {}, products: { "SECRET-SKU": {} } },
      published_at: "2026-11-05T10:00:00.000Z",
      pending: [{ kind: "config", key: "k", field: "f", label: "l" }],
      checked_at: "2026-11-05T10:05:00.000Z",
      check_error: "x",
      run: {
        ...run("success"),
        snapshot: { config: {}, products: {} },
        snapshot_hash: "abc",
      },
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify([{ state: legacy }]), { status: 200 }),
      ),
    );
    const s = await readPublishState(env, "t1");
    expect(s).toEqual({
      version: 1,
      published_at: "2026-11-05T10:00:00.000Z",
      run: run("success"),
    });
    expect(JSON.stringify(s)).not.toContain("SECRET-SKU");
  });

  it("throws publish_state_read_failed_500 on error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("boom", { status: 500 })),
    );
    await expect(readPublishState(env, "t1")).rejects.toThrow(
      "publish_state_read_failed_500",
    );
  });
});

describe("writePublishState", () => {
  it("upserts with merge-duplicates y guarda solo run_status como columna", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);
    const state: PublishState = {
      ...emptyPublishState(),
      run: run("in_progress"),
    };
    await writePublishState(env, "t1", state);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(url).toContain(
      "/rest/v1/tenant_publish_state?on_conflict=tenant_id",
    );
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Prefer).toBe(
      "resolution=merge-duplicates,return=minimal",
    );
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body.tenant_id).toBe("t1");
    expect(body.run_status).toBe("in_progress");
    expect(body.state).toEqual(state);
    expect(body).not.toHaveProperty("pending_count");
    expect(body).not.toHaveProperty("checked_at");
  });

  it("throws publish_state_write_failed_<status> on error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("no", { status: 403 })),
    );
    await expect(
      writePublishState(env, "t1", emptyPublishState()),
    ).rejects.toThrow("publish_state_write_failed_403");
  });
});

describe("listRunStatuses", () => {
  it("lee solo tenant_id y run_status", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify([{ tenant_id: "t1", run_status: "queued" }]),
          { status: 200 },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const out = await listRunStatuses(env);
    expect(String((fetchMock.mock.calls as unknown[][])[0]?.[0])).toContain(
      "select=tenant_id,run_status",
    );
    expect(out).toEqual([{ tenant_id: "t1", run_status: "queued" }]);
  });
});

describe("claimPublishSlot (V-09)", () => {
  const STATE = { ...emptyPublishState(), run: null } as PublishState;
  afterEach(() => vi.unstubAllGlobals());

  function stubRpc(status: number, body: unknown) {
    const calls: { url: string; body: Record<string, unknown> }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
        return new Response(JSON.stringify(body), { status });
      }),
    );
    return calls;
  }

  it("calls the RPC with the tenant, the queued state and the stale cutoff", async () => {
    const calls = stubRpc(200, true);
    await claimPublishSlot(fakeEnv, "t1", STATE, "2026-11-06T11:30:00.000Z");
    expect(calls[0]!.url).toContain("/rest/v1/rpc/claim_publish_slot");
    expect(calls[0]!.body).toEqual({
      p_tenant_id: "t1",
      p_state: STATE,
      p_stale_before: "2026-11-06T11:30:00.000Z",
    });
  });

  it("returns true when it won the slot and false when it did not", async () => {
    stubRpc(200, true);
    expect(await claimPublishSlot(fakeEnv, "t1", STATE, "x")).toBe(true);
    stubRpc(200, false);
    expect(await claimPublishSlot(fakeEnv, "t1", STATE, "x")).toBe(false);
  });

  it("throws on a database error instead of pretending it won", async () => {
    stubRpc(500, { message: "boom" });
    await expect(claimPublishSlot(fakeEnv, "t1", STATE, "x")).rejects.toThrow(
      /publish_slot_claim_failed_500/,
    );
  });
});
