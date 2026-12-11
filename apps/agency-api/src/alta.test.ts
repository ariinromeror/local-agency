import { describe, expect, it, vi } from "vitest";
import {
  confirmAlta,
  parseAltaConfirm,
  runAltaCheck,
  summarizeAlta,
  type AltaContext,
  type AltaDeps,
  type AltaView,
} from "./alta.js";
import { SITE_LIVE_TIMEOUT_MS, type Light } from "./alta-lights.js";
import type { AltaItemId, AltaStepId } from "./alta-types.js";
import type { AgencyApiEnv } from "./env.js";
import { fakeEnv } from "./fake-supabase.js";
import { emptyPublishState } from "./publish-state.js";
import type { TenantListRow } from "./tenants.js";

const TENANT = "11111111-1111-4111-8111-111111111111";
const SITE = "https://horno.pages.dev";
const T0 = Date.parse("2026-11-09T12:00:00.000Z");
const env = fakeEnv;

type Setup = {
  tenant?: Partial<TenantListRow> | null;
  branding?: Record<string, unknown>;
  publishedAt?: string | null;
  /** What the «Catálogo» light reads from the database (default: a product with a photo). */
  catalog?: Light;
  fetchImpl?: typeof fetch;
  mergeFails?: boolean;
};

/** A complete, healthy business; each test changes only what it is about. */
function setup(o: Setup = {}) {
  const branding: Record<string, unknown> = {
    alta_turnstile: { site_url: SITE, at: "2026-11-01T00:00:00.000Z" },
    ...o.branding,
  };
  const tenant =
    o.tenant === null
      ? null
      : ({
          id: TENANT,
          slug: "horno",
          name: "Horno",
          owner_name: "Ana",
          status: "active",
          paid_until: "2026-12-01T00:00:00.000Z",
          site_url: SITE,
          telegram_ops_chat_id: "111",
          web_rebuild_enabled: true,
          ...o.tenant,
        } as TenantListRow);
  const fetchImpl =
    o.fetchImpl ??
    (vi.fn(async () => new Response("ok", { status: 200 })) as typeof fetch);
  const mergeBranding = vi.fn(
    async (
      _env: AgencyApiEnv,
      _id: string,
      patch: Record<string, unknown>,
      remove: string[] = [],
    ) => {
      if (o.mergeFails) throw new Error("tenant_branding_merge failed");
      Object.assign(branding, patch);
      for (const key of remove) delete branding[key];
      return { ...branding };
    },
  );
  const deps = {
    now: () => T0,
    fetchImpl,
    readCatalogLight: async () => o.catalog ?? { status: "ok" as const },
    getTenant: async () => tenant,
    readBranding: async () => ({ ...branding }),
    readPublishState: async () => ({
      ...emptyPublishState(),
      published_at:
        o.publishedAt === undefined
          ? "2026-11-05T00:00:00.000Z"
          : o.publishedAt,
    }),
    mergeBranding,
  } satisfies AltaDeps;
  return { deps, mergeBranding, fetchImpl, branding };
}

const light = (view: AltaView, id: AltaItemId) =>
  view.steps.flatMap((s) => s.items).find((i) => i.id === id)!;
const step = (view: AltaView, id: AltaStepId) =>
  view.steps.find((s) => s.id === id)!;

describe("runAltaCheck: everything in order", () => {
  it("has no missing or warn lights and 4 steps in ok (6 lights)", async () => {
    const { deps } = setup();
    const view = await runAltaCheck(env, TENANT, deps);
    expect(view.checked_at).toBe("2026-11-09T12:00:00.000Z");
    expect(view.missing).toBe(0);
    expect(view.warn).toBe(0);
    expect(view.steps.map((s) => [s.id, s.status])).toEqual([
      ["catalog", "ok"],
      ["web", "ok"],
      ["telegram", "ok"],
      ["publish", "ok"],
    ]);
    const context: AltaContext = view.context;
    expect(context).toEqual({
      site_url: SITE,
      store_name: "Horno",
      owner_name: "Ana",
      paid_until: "2026-12-01T00:00:00.000Z",
    });
  });
});

describe("runAltaCheck: web, Telegram and billing", () => {
  it("without a web: site_saved is missing no_site and turnstile waits", async () => {
    const view = await runAltaCheck(
      env,
      TENANT,
      setup({ tenant: { site_url: null } }).deps,
    );
    expect(light(view, "site_saved")).toMatchObject({
      status: "missing",
      reason: "no_site",
    });
    expect(light(view, "turnstile").status).toBe("waiting");
  });

  it("a web in <código>.mimbri.com is a saved web (site_saved ok)", async () => {
    const view = await runAltaCheck(
      env,
      TENANT,
      setup({ tenant: { site_url: "https://horno.mimbri.com" } }).deps,
    );
    expect(light(view, "site_saved")).toMatchObject({ status: "ok" });
  });

  it("a web that is neither *.pages.dev nor *.mimbri.com is missing not_pages_dev", async () => {
    const view = await runAltaCheck(
      env,
      TENANT,
      setup({ tenant: { site_url: "https://tienda.com" } }).deps,
    );
    expect(light(view, "site_saved")).toMatchObject({
      status: "missing",
      reason: "not_pages_dev",
    });
  });

  it("turnstile confirmed for an old web is warn not_confirmed", async () => {
    const { deps } = setup({
      branding: {
        alta_turnstile: { site_url: "https://old.pages.dev", at: "x" },
      },
    });
    const view = await runAltaCheck(env, TENANT, deps);
    expect(light(view, "turnstile")).toMatchObject({
      status: "warn",
      reason: "not_confirmed",
    });
  });

  it("without a Telegram chat: missing no_chat", async () => {
    const view = await runAltaCheck(
      env,
      TENANT,
      setup({ tenant: { telegram_ops_chat_id: null } }).deps,
    );
    expect(light(view, "telegram")).toMatchObject({
      status: "missing",
      reason: "no_chat",
    });
  });

  it.each([
    ["paused", "paused"],
    ["canceled", "paused"],
    ["active", "billing_expired"],
    ["trialing", "billing_expired"],
  ])(
    "billing off with status %s is missing %s, with paid_until",
    async (status, reason) => {
      const { deps } = setup({
        tenant: { web_rebuild_enabled: false, status },
      });
      const view = await runAltaCheck(env, TENANT, deps);
      expect(light(view, "billing")).toEqual({
        id: "billing",
        status: "missing",
        reason,
        data: { paid_until: "2026-12-01T00:00:00.000Z" },
      });
    },
  );

  it("billing ok still carries paid_until", async () => {
    const view = await runAltaCheck(env, TENANT, setup().deps);
    expect(light(view, "billing")).toMatchObject({
      status: "ok",
      data: { paid_until: "2026-12-01T00:00:00.000Z" },
    });
  });
});

describe("runAltaCheck: site_live", () => {
  it("never published: waiting, and no request is made", async () => {
    const { deps, fetchImpl } = setup({ publishedAt: null });
    const view = await runAltaCheck(env, TENANT, deps);
    expect(light(view, "site_live").status).toBe("waiting");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("a web with no address is waiting too, without a request", async () => {
    const { deps, fetchImpl } = setup({ tenant: { site_url: null } });
    const view = await runAltaCheck(env, TENANT, deps);
    expect(light(view, "site_live").status).toBe("waiting");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("answers below 400 are ok, and the call carries a timeout signal", async () => {
    const { deps, fetchImpl } = setup();
    const view = await runAltaCheck(env, TENANT, deps);
    expect(light(view, "site_live").status).toBe("ok");
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock
      .calls[0] as [string, RequestInit];
    expect(url).toBe(SITE);
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(SITE_LIVE_TIMEOUT_MS).toBe(5_000);
  });

  it("a 503 is warn site_down with the http status", async () => {
    const { deps } = setup({
      fetchImpl: vi.fn(
        async () => new Response("x", { status: 503 }),
      ) as typeof fetch,
    });
    const view = await runAltaCheck(env, TENANT, deps);
    expect(light(view, "site_live")).toEqual({
      id: "site_live",
      status: "warn",
      reason: "site_down",
      data: { http_status: 503 },
    });
  });

  it("a request that fails (timeout) is warn site_down without data", async () => {
    const { deps } = setup({
      fetchImpl: vi.fn(async () => {
        throw new DOMException("timed out", "AbortError");
      }) as typeof fetch,
    });
    const view = await runAltaCheck(env, TENANT, deps);
    expect(light(view, "site_live")).toEqual({
      id: "site_live",
      status: "warn",
      reason: "site_down",
    });
  });
});

describe("runAltaCheck: the saved summary", () => {
  it("saves one summary with the first missing light", async () => {
    const { deps, mergeBranding } = setup({
      tenant: { telegram_ops_chat_id: null },
      branding: { alta_turnstile: undefined },
    });
    await runAltaCheck(env, TENANT, deps);
    expect(mergeBranding).toHaveBeenCalledTimes(1);
    expect(mergeBranding).toHaveBeenCalledWith(env, TENANT, {
      alta_check: {
        checked_at: "2026-11-09T12:00:00.000Z",
        missing: 1,
        warn: 1,
        first_issue: {
          step: "telegram",
          item: "telegram",
          status: "missing",
          reason: "no_chat",
        },
      },
    });
  });

  it("with only warnings, first_issue is the first warning", async () => {
    const { deps, mergeBranding } = setup({
      branding: { alta_turnstile: undefined },
    });
    await runAltaCheck(env, TENANT, deps);
    expect(mergeBranding).toHaveBeenCalledWith(env, TENANT, {
      alta_check: expect.objectContaining({
        missing: 0,
        warn: 1,
        first_issue: {
          step: "web",
          item: "turnstile",
          status: "warn",
          reason: "not_confirmed",
        },
      }),
    });
  });

  it("with everything in order, first_issue is null", async () => {
    const { deps, mergeBranding } = setup();
    await runAltaCheck(env, TENANT, deps);
    expect(mergeBranding).toHaveBeenCalledWith(env, TENANT, {
      alta_check: expect.objectContaining({ first_issue: null }),
    });
  });

  it("summarizeAlta uses a null reason when the light has none", () => {
    const view = {
      checked_at: "2026-11-09T12:00:00.000Z",
      missing: 1,
      warn: 0,
      steps: [
        {
          id: "catalog",
          status: "missing",
          items: [{ id: "catalog_ready", status: "missing" }],
        },
      ],
    } as unknown as AltaView;
    expect(summarizeAlta(view).first_issue).toEqual({
      step: "catalog",
      item: "catalog_ready",
      status: "missing",
      reason: null,
    });
  });

  it("a failed save still returns the view", async () => {
    const { deps } = setup({ mergeFails: true });
    const view = await runAltaCheck(env, TENANT, deps);
    expect(view.missing).toBe(0);
  });

  it("an unknown business is a 404 tenant_not_found", async () => {
    const { deps } = setup({ tenant: null });
    await expect(runAltaCheck(env, TENANT, deps)).rejects.toMatchObject({
      code: "tenant_not_found",
      status: 404,
    });
  });
});

describe("confirmAlta", () => {
  it("saves the antibot confirmation tied to the current web", async () => {
    const { deps, mergeBranding } = setup({
      branding: { alta_turnstile: undefined },
    });
    const view = await confirmAlta(
      env,
      TENANT,
      { item: "turnstile", done: true },
      deps,
    );
    expect(mergeBranding).toHaveBeenNthCalledWith(1, env, TENANT, {
      alta_turnstile: { site_url: SITE, at: "2026-11-09T12:00:00.000Z" },
    });
    expect(light(view, "turnstile").status).toBe("ok");
  });

  it("unchecking removes the key and the light goes back to warn", async () => {
    const { deps, mergeBranding } = setup();
    const view = await confirmAlta(
      env,
      TENANT,
      { item: "turnstile", done: false },
      deps,
    );
    expect(mergeBranding).toHaveBeenNthCalledWith(1, env, TENANT, {}, [
      "alta_turnstile",
    ]);
    expect(light(view, "turnstile")).toMatchObject({
      status: "warn",
      reason: "not_confirmed",
    });
  });

  it("confirming the antibot without a web is a 422 and writes nothing", async () => {
    const { deps, mergeBranding } = setup({ tenant: { site_url: null } });
    await expect(
      confirmAlta(env, TENANT, { item: "turnstile", done: true }, deps),
    ).rejects.toMatchObject({ code: "alta_confirm_needs_site", status: 422 });
    expect(mergeBranding).not.toHaveBeenCalled();
  });

  it("an unknown business is a 404", async () => {
    const { deps } = setup({ tenant: null });
    await expect(
      confirmAlta(env, TENANT, { item: "turnstile", done: true }, deps),
    ).rejects.toMatchObject({ code: "tenant_not_found", status: 404 });
  });
});

describe("parseAltaConfirm", () => {
  it("accepts the antibot item with a boolean", () => {
    expect(parseAltaConfirm({ item: "turnstile", done: false })).toEqual({
      item: "turnstile",
      done: false,
    });
  });

  it.each([
    [{ item: "sheet_shared", done: true }],
    [{ item: "nope", done: true }],
    [{ item: "turnstile" }],
    [{ item: "turnstile", done: "yes" }],
    [null],
    ["x"],
  ])("rejects %j", (body) => {
    expect(() => parseAltaConfirm(body)).toThrow("invalid_alta_confirm");
  });
});

describe("runAltaCheck: the Catálogo light", () => {
  it("a panel business without products is missing and blocks the step", async () => {
    const { deps } = setup({
      catalog: { status: "missing", reason: "no_products" },
    });
    const view = await runAltaCheck(env, TENANT, deps);
    expect(light(view, "catalog_ready")).toMatchObject({
      status: "missing",
      reason: "no_products",
    });
    expect(step(view, "catalog").status).toBe("missing");
    expect(view.missing).toBe(1);
  });

  it("is the first issue of the saved summary", async () => {
    const { deps, mergeBranding } = setup({
      catalog: { status: "missing", reason: "no_products" },
    });
    await runAltaCheck(env, TENANT, deps);
    expect(mergeBranding).toHaveBeenCalledWith(env, TENANT, {
      alta_check: expect.objectContaining({
        first_issue: {
          step: "catalog",
          item: "catalog_ready",
          status: "missing",
          reason: "no_products",
        },
      }),
    });
  });

  it("an unreadable catalog is a warning, not a crash of the whole review", async () => {
    const { deps } = setup({
      catalog: { status: "warn", reason: "unavailable" },
    });
    const view = await runAltaCheck(env, TENANT, deps);
    expect(light(view, "catalog_ready").status).toBe("warn");
    expect(view.warn).toBe(1);
  });
});
