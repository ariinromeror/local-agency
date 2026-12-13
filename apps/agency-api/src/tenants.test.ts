import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeEnv } from "./fake-supabase.js";
import {
  advanceProvisioning,
  broadcastDryRun,
  getProvisioning,
} from "./provisioning.js";
import {
  createTenant,
  listTenants,
  parsePatchTenant,
  patchTenant,
} from "./tenants.js";

const TENANT = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const OLD_SHEET = "1f2oIqFVqwxyzABCDEFghijkLMNOPQRSTUVW"; // an old CRM may still send one
const SITE = "https://horno-del-barrio.pages.dev";

type Call = { method: string; url: string; body: unknown };
type Owners = Record<string, string[]>; // stored value -> tenant ids that use it

type StubOpts = {
  /** Values already used by OTHER tenants (the database unique constraint). */
  inUse?: { site?: Owners; telegram?: Owners };
  /** Force the answer of set_tenant_integration (e.g. a foreign-key violation). */
  setAnswer?: { status: number; body: string };
  columnPatchRows?: unknown[];
  /** Body of tenant_entitlements (default: a valid one with grace_days 5). */
  entitlements?: unknown;
  /** What the tenant row embeds from tenant_integrations. */
  tenantIntegrations?: { kind: string; external_id: string }[];
  /** Rows returned by the unfiltered tenants list (broadcast / queue). */
  tenantList?: unknown[];
};

const VALID_ENTITLEMENTS = {
  effective_status: "active",
  messaging_enabled: true,
  web_rebuild_enabled: true,
  grace_days: 5,
};

/** Fake Supabase REST + RPC: records every call and answers what the code under test needs. */
function stubSupabase(opts: StubOpts = {}) {
  const calls: Call[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ method, url: u, body });
      const json = (b: unknown, status = 200) => Response.json(b, { status });

      if (u.includes("/rpc/set_tenant_integration")) {
        if (opts.setAnswer)
          return new Response(opts.setAnswer.body, {
            status: opts.setAnswer.status,
          });
        const { p_tenant_id, p_kind, p_external_id } = body as {
          p_tenant_id: string;
          p_kind: "site" | "telegram";
          p_external_id: string | null;
        };
        const value =
          p_kind === "site"
            ? (p_external_id ?? "").replace(/\/+$/, "")
            : (p_external_id ?? "");
        const clash = (opts.inUse?.[p_kind]?.[value] ?? []).some(
          (id) => id !== p_tenant_id,
        );
        if (value !== "" && clash) {
          return json(
            {
              code: "23505",
              message:
                'duplicate key value violates unique constraint "tenant_integrations_kind_external_unique"',
            },
            409,
          );
        }
        return json(null);
      }
      if (u.includes("/rpc/tenant_branding_merge")) return json({});
      if (u.includes("/rpc/tenant_entitlements")) {
        return json(
          opts.entitlements === undefined
            ? VALID_ENTITLEMENTS
            : opts.entitlements,
        );
      }
      if (method === "GET" && u.includes("/rest/v1/tenants?id=eq.")) {
        return json([
          {
            id: TENANT,
            slug: "horno",
            name: "Horno",
            country_code: "EC",
            status: "active",
            paid_until: null,
            order_channel: "telegram_ops",
            fulfillment_methods: "both",
            trial_days: 14,
            plan_days: null,
            branding: { template_id: "panaderia" },
            tenant_integrations: opts.tenantIntegrations ?? [],
          },
        ]);
      }
      if (method === "GET" && u.includes("/rest/v1/tenants?select="))
        return json(opts.tenantList ?? []);
      if (method === "PATCH") {
        return json(
          opts.columnPatchRows ?? [
            { id: TENANT, slug: "horno", name: "Horno" },
          ],
        );
      }
      return json([]);
    }),
  );
  const sets = () =>
    calls
      .filter((c) => c.url.includes("/rpc/set_tenant_integration"))
      .map(
        (c) =>
          c.body as {
            p_tenant_id: string;
            p_kind: string;
            p_external_id: string | null;
          },
      );
  const merges = () =>
    calls
      .filter((c) => c.url.includes("/rpc/tenant_branding_merge"))
      .map(
        (c) =>
          c.body as {
            p_tenant_id: string;
            p_patch: Record<string, unknown>;
            p_remove: string[];
          },
      );
  const columnPatches = () => calls.filter((c) => c.method === "PATCH");
  const writes = () => [...sets(), ...merges(), ...columnPatches()];
  return { calls, sets, merges, columnPatches, writes };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("an old CRM that still sends sheet_id (B10)", () => {
  it("parsePatchTenant ignores it, valid or not: nothing about Sheets is saved", () => {
    expect(parsePatchTenant({ sheet_id: OLD_SHEET, name: "Horno" })).toEqual({
      name: "Horno",
    });
    expect(parsePatchTenant({ sheet_id: "abc", name: "Horno" })).toEqual({
      name: "Horno",
    });
    expect(parsePatchTenant({ sheet_id: null, name: "Horno" })).toEqual({
      name: "Horno",
    });
  });
});

describe("tope de fotos por negocio (paso 17)", () => {
  it("parsePatchTenant acepta un entero de 0 a 5000", () => {
    expect(parsePatchTenant({ photo_quota: 1400 })).toEqual({
      photo_quota: 1400,
    });
    expect(parsePatchTenant({ photo_quota: 0 })).toEqual({ photo_quota: 0 });
    expect(parsePatchTenant({ photo_quota: 5000 })).toEqual({
      photo_quota: 5000,
    });
  });

  it.each(["mil", 6000, -1, 1.5, null, "1400", Number.NaN])(
    "parsePatchTenant rechaza %j con 400 invalid_photo_quota",
    (bad) => {
      expect(() => parsePatchTenant({ photo_quota: bad })).toThrow(
        expect.objectContaining({ code: "invalid_photo_quota", status: 400 }),
      );
    },
  );

  it("patchTenant lo guarda como columna, sin tocar integraciones ni branding", async () => {
    const { columnPatches, sets, merges } = stubSupabase();
    await patchTenant(fakeEnv, TENANT, { photo_quota: 1400 });
    expect(columnPatches()).toHaveLength(1);
    expect(columnPatches()[0]?.body).toMatchObject({ photo_quota: 1400 });
    expect(sets()).toHaveLength(0);
    expect(merges()).toHaveLength(0);
  });

  it("la ficha pide la columna a la base", async () => {
    const { calls } = stubSupabase();
    await patchTenant(fakeEnv, TENANT, { name: "Nuevo" });
    const get = calls.find(
      (c) => c.method === "GET" && c.url.includes("/rest/v1/tenants?"),
    );
    expect(get?.url).toContain("photo_quota");
  });
});

describe("integrations live in tenant_integrations (T28 / ADR 021)", () => {
  it("patchTenant saves a site_url through set_tenant_integration, not through branding", async () => {
    const { sets, merges, columnPatches } = stubSupabase();
    await patchTenant(fakeEnv, TENANT, { site_url: SITE });
    expect(sets()).toEqual([
      { p_tenant_id: TENANT, p_kind: "site", p_external_id: SITE },
    ]);
    expect(merges()).toHaveLength(0);
    expect(columnPatches()).toHaveLength(0);
  });

  it("clearing a field sends a null value (the function deletes the integration)", async () => {
    const { sets } = stubSupabase();
    await patchTenant(fakeEnv, TENANT, { site_url: null });
    expect(sets()).toEqual([
      { p_tenant_id: TENANT, p_kind: "site", p_external_id: null },
    ]);
  });

  it("look ids go in brandingPatch, and null goes in brandingRemove", async () => {
    const { merges } = stubSupabase();
    await patchTenant(fakeEnv, TENANT, {
      palette_id: "marfil-cafe",
      font_pair_id: null,
      accent_override: null,
    });
    expect(merges()).toEqual([
      {
        p_tenant_id: TENANT,
        p_patch: { palette_id: "marfil-cafe" },
        p_remove: ["font_pair_id", "accent_override"],
      },
    ]);
  });

  it("a theme change goes through the atomic branding merge and writes nothing else", async () => {
    const { merges, sets, columnPatches } = stubSupabase();
    await patchTenant(fakeEnv, TENANT, { theme_id: "soft-beauty" });
    expect(merges()).toEqual([
      {
        p_tenant_id: TENANT,
        p_patch: { theme_id: "soft-beauty" },
        p_remove: [],
      },
    ]);
    expect(sets()).toHaveLength(0);
    expect(columnPatches()).toHaveLength(0);
  });

  it("an owner_name goes through one atomic branding merge and writes nothing else", async () => {
    const { merges, sets, columnPatches } = stubSupabase();
    await patchTenant(fakeEnv, TENANT, { owner_name: "Ana" });
    expect(merges()).toEqual([
      { p_tenant_id: TENANT, p_patch: { owner_name: "Ana" }, p_remove: [] },
    ]);
    expect(sets()).toHaveLength(0);
    expect(columnPatches()).toHaveLength(0);
  });

  it("a null owner_name removes the key", async () => {
    const { merges } = stubSupabase();
    await patchTenant(fakeEnv, TENANT, { owner_name: null });
    expect(merges()).toEqual([
      { p_tenant_id: TENANT, p_patch: {}, p_remove: ["owner_name"] },
    ]);
  });

  it("theme and owner_name travel in a single merge call", async () => {
    const { merges } = stubSupabase();
    await patchTenant(fakeEnv, TENANT, {
      theme_id: "warm-bakery",
      owner_name: "Ana",
    });
    expect(merges()).toEqual([
      {
        p_tenant_id: TENANT,
        p_patch: { theme_id: "warm-bakery", owner_name: "Ana" },
        p_remove: [],
      },
    ]);
  });

  it("writes integrations first, then columns, then the theme", async () => {
    const { calls } = stubSupabase();
    await patchTenant(fakeEnv, TENANT, {
      name: "Nuevo nombre",
      site_url: SITE,
      theme_id: "warm-bakery",
    });
    const order = calls
      .filter(
        (c) =>
          c.url.includes("/rpc/set_tenant_integration") ||
          c.method === "PATCH" ||
          c.url.includes("/rpc/tenant_branding_merge"),
      )
      .map((c) =>
        c.url.includes("/rpc/set_tenant_integration")
          ? "integration"
          : c.method === "PATCH"
            ? "columns"
            : "theme",
      );
    expect(order).toEqual(["integration", "columns", "theme"]);
  });

  it("when the database rejects an integration the theme is not written", async () => {
    const { merges } = stubSupabase({ inUse: { site: { [SITE]: [OTHER] } } });
    await expect(
      patchTenant(fakeEnv, TENANT, { site_url: SITE, theme_id: "soft-beauty" }),
    ).rejects.toThrow("invalid_site_url_in_use");
    expect(merges()).toHaveLength(0);
  });

  it("a name-only change updates the column and touches no integration or branding", async () => {
    const { sets, merges, columnPatches } = stubSupabase();
    await patchTenant(fakeEnv, TENANT, { name: "Horno nuevo" });
    expect(sets()).toHaveLength(0);
    expect(merges()).toHaveLength(0);
    expect(columnPatches()).toHaveLength(1);
    expect(columnPatches()[0]!.body).toMatchObject({ name: "Horno nuevo" });
    expect(columnPatches()[0]!.body as object).not.toHaveProperty("branding");
  });

  it("a column change plus an integration change does both", async () => {
    const { sets, columnPatches } = stubSupabase();
    await patchTenant(fakeEnv, TENANT, { name: "Horno", site_url: SITE });
    expect(columnPatches()).toHaveLength(1);
    expect(sets()).toHaveLength(1);
  });

  it("returns the tenant with the integrations read from the database", async () => {
    stubSupabase({
      tenantIntegrations: [
        { kind: "site", external_id: SITE },
        { kind: "telegram", external_id: "-100123456" },
      ],
    });
    const t = await patchTenant(fakeEnv, TENANT, { name: "Horno" });
    expect(t).toMatchObject({
      site_url: SITE,
      telegram_ops_chat_id: "-100123456",
    });
    expect(t).not.toHaveProperty("sheet_id");
    expect(t).not.toHaveProperty("catalog_source");
  });

  it("a tenant with no integrations has null for each", async () => {
    stubSupabase();
    const t = await patchTenant(fakeEnv, TENANT, { name: "Horno" });
    expect(t).toMatchObject({
      site_url: null,
      telegram_ops_chat_id: null,
    });
  });
});

describe("uniqueness is enforced by the database (V-05)", () => {
  it("a site_url used by another tenant is invalid_site_url_in_use and nothing else is written", async () => {
    const { columnPatches } = stubSupabase({
      inUse: { site: { [SITE]: [OTHER] } },
    });
    await expect(
      patchTenant(fakeEnv, TENANT, { name: "X", site_url: SITE }),
    ).rejects.toThrow("invalid_site_url_in_use");
    expect(columnPatches()).toHaveLength(0); // the integration goes first, so the name was not changed
  });

  it("a trailing slash is the same site", async () => {
    stubSupabase({ inUse: { site: { [SITE]: [OTHER] } } });
    await expect(
      patchTenant(fakeEnv, TENANT, { site_url: `${SITE}/` }),
    ).rejects.toThrow("invalid_site_url_in_use");
  });

  it("the same tenant can save its own value again", async () => {
    stubSupabase({ inUse: { site: { [SITE]: [TENANT] } } });
    await expect(
      patchTenant(fakeEnv, TENANT, { site_url: SITE }),
    ).resolves.toBeDefined();
  });

  it("the error is a 400 ApiError with the code, not a generic failure", async () => {
    stubSupabase({ inUse: { site: { [SITE]: [OTHER] } } });
    const err = await patchTenant(fakeEnv, TENANT, { site_url: SITE }).catch(
      (e) => e,
    );
    expect(err).toMatchObject({ code: "invalid_site_url_in_use", status: 400 });
  });

  it("a foreign-key violation (unknown tenant) is tenant_not_found, a 404", async () => {
    stubSupabase({
      setAnswer: {
        status: 409,
        body: JSON.stringify({
          code: "23503",
          message: "insert or update violates foreign key",
        }),
      },
    });
    const err = await patchTenant(fakeEnv, TENANT, { site_url: SITE }).catch(
      (e) => e,
    );
    expect(err).toMatchObject({ code: "tenant_not_found", status: 404 });
  });

  it("an unexpected database failure stays a generic error (no invented code)", async () => {
    stubSupabase({ setAnswer: { status: 500, body: "boom" } });
    const err = await patchTenant(fakeEnv, TENANT, { site_url: SITE }).catch(
      (e) => e,
    );
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toHaveProperty("status");
  });

  it("an unknown tenant is tenant_not_found when only columns change", async () => {
    stubSupabase({ columnPatchRows: [] });
    await expect(patchTenant(fakeEnv, TENANT, { name: "X" })).rejects.toThrow(
      "tenant_not_found",
    );
  });
});

describe("provisioning uses tenant_integrations too (T28)", () => {
  it("advanceProvisioning saves the site as an integration and only the checklist in branding", async () => {
    const { sets, merges } = stubSupabase();
    await advanceProvisioning(fakeEnv, TENANT, {
      step: "site_url",
      status: "manual",
      site_url: SITE,
    });
    expect(sets()).toEqual([
      { p_tenant_id: TENANT, p_kind: "site", p_external_id: SITE },
    ]);
    // The fake keeps no state, so getProvisioning may add an initial-checklist merge after this one;
    // the first merge is the one that carries the operator's change.
    expect(Object.keys(merges()[0]!.p_patch)).toEqual(["provisioning"]);
  });

  it("saves site_url and the Telegram chat the same way", async () => {
    const { sets } = stubSupabase();
    await advanceProvisioning(fakeEnv, TENANT, {
      step: "pages_rebuild",
      status: "done",
      site_url: SITE,
      telegram_chat_id: "-100777",
    });
    expect(sets()).toEqual([
      { p_tenant_id: TENANT, p_kind: "site", p_external_id: SITE },
      { p_tenant_id: TENANT, p_kind: "telegram", p_external_id: "-100777" },
    ]);
  });

  it("without new identifiers it writes only the checklist", async () => {
    const { sets, merges } = stubSupabase();
    await advanceProvisioning(fakeEnv, TENANT, {
      step: "pages_rebuild",
      status: "done",
    });
    expect(sets()).toHaveLength(0);
    expect(Object.keys(merges()[0]!.p_patch)).toEqual(["provisioning"]);
  });

  it("a site_url used by another tenant is rejected", async () => {
    stubSupabase({ inUse: { site: { [SITE]: [OTHER] } } });
    await expect(
      advanceProvisioning(fakeEnv, TENANT, {
        step: "pages_rebuild",
        status: "done",
        site_url: SITE,
      }),
    ).rejects.toThrow("invalid_site_url_in_use");
  });

  it("getProvisioning reads site_url from the integrations and no longer carries Sheet fields", async () => {
    stubSupabase({
      tenantIntegrations: [{ kind: "site", external_id: SITE }],
    });
    const p = await getProvisioning(fakeEnv, TENANT);
    expect(p).toMatchObject({ site_url: SITE });
    expect(p).not.toHaveProperty("sheet_id");
    expect(p).not.toHaveProperty("service_accounts");
  });

  it("getProvisioning says the Telegram chat is connected when the integration exists", async () => {
    stubSupabase({
      tenantIntegrations: [{ kind: "telegram", external_id: "-100123456" }],
    });
    const p = await getProvisioning(fakeEnv, TENANT);
    expect(p).toMatchObject({ telegram_connected: true });
  });

  it("getProvisioning says it is not connected without a Telegram integration", async () => {
    stubSupabase({
      tenantIntegrations: [{ kind: "site", external_id: SITE }],
    });
    const p = await getProvisioning(fakeEnv, TENANT);
    expect(p).toMatchObject({ telegram_connected: false });
  });

  it("broadcastDryRun decides who is ready from the Telegram integration", async () => {
    stubSupabase({
      tenantList: [
        {
          id: "a",
          slug: "a",
          status: "active",
          branding: {},
          tenant_integrations: [
            { kind: "telegram", external_id: "-100123456" },
          ],
        },
        {
          id: "b",
          slug: "b",
          status: "active",
          branding: {},
          tenant_integrations: [],
        },
        {
          id: "c",
          slug: "c",
          status: "canceled",
          branding: {},
          tenant_integrations: [
            { kind: "telegram", external_id: "-100999999" },
          ],
        },
        {
          id: "d",
          slug: "d",
          status: "trialing",
          branding: {},
          tenant_integrations: [
            { kind: "telegram", external_id: "no-es-un-chat" },
          ],
        },
      ],
    });
    const out = await broadcastDryRun(fakeEnv);
    expect(out.tenants.map((t) => [t.slug, t.ready])).toEqual([
      ["a", true],
      ["b", false],
      ["d", false],
    ]);
    expect(out).toMatchObject({ eligible: 1, missing_chat: 2 });
  });
});

describe("listTenants: one call, not one per tenant (AR-05)", () => {
  const NOW = Date.parse("2026-11-06T12:00:00.000Z");
  const DAY = 24 * 60 * 60 * 1000;

  function element(i: number, over: Record<string, unknown> = {}) {
    return {
      id: `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`,
      slug: `negocio-${String(i).padStart(2, "0")}`,
      name: `Negocio ${i}`,
      country_code: "EC",
      status: "active",
      paid_until: new Date(NOW + 10 * DAY).toISOString(),
      order_channel: "telegram_ops",
      fulfillment_methods: "both",
      trial_days: 14,
      plan_days: 30,
      branding: {
        template_id: "panaderia",
        provisioning: { steps: [{ status: "done" }, { status: "pending" }] },
      },
      integrations: {
        site: `https://n${i}.pages.dev`,
        telegram: "-100555",
      },
      entitlements: { ...VALID_ENTITLEMENTS },
      ...over,
    };
  }

  function stubList(items: unknown[], status = 200) {
    const calls: { url: string; body: string | null }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        calls.push({
          url: String(url),
          body: init?.body ? String(init.body) : null,
        });
        return new Response(JSON.stringify(items), { status });
      }),
    );
    return calls;
  }

  it("makes exactly one request for 50 tenants, to the list function", async () => {
    const calls = stubList(
      Array.from({ length: 50 }, (_v, i) => element(i + 1)),
    );
    const out = await listTenants(fakeEnv);
    expect(out).toHaveLength(50);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toContain("/rest/v1/rpc/tenants_with_entitlements");
  });

  it("maps the columns, the entitlements and the integrations", async () => {
    stubList([element(1)]);
    const [t] = await listTenants(fakeEnv);
    expect(t).toMatchObject({
      slug: "negocio-01",
      name: "Negocio 1",
      country_code: "EC",
      status: "active",
      order_channel: "telegram_ops",
      fulfillment_methods: "both",
      trial_days: 14,
      plan_days: 30,
      effective_status: "active",
      messaging_enabled: true,
      web_rebuild_enabled: true,
      grace_days: 5,
      site_url: "https://n1.pages.dev",
      telegram_ops_chat_id: "-100555",
      template_id: "panaderia",
      provisioning_done: 1,
      provisioning_total: 2,
    });
  });

  it("the checklist counts of an old business ignore the Sheet steps (B4)", async () => {
    stubList([
      element(1, {
        branding: {
          provisioning: {
            steps: [
              { id: "sheet_clone", status: "done" },
              { id: "sheet_seed", status: "done" },
              { id: "site_url", status: "done" },
              { id: "pages_rebuild", status: "pending" },
            ],
          },
        },
      }),
    ]);
    const [t] = await listTenants(fakeEnv);
    expect(t).toMatchObject({ provisioning_done: 1, provisioning_total: 2 });
  });

  describe("alta summary and owner_name", () => {
    const SUMMARY = {
      checked_at: "2026-11-09T10:00:00.000Z",
      missing: 1,
      warn: 2,
      first_issue: {
        step: "telegram",
        item: "telegram",
        status: "missing",
        reason: "no_chat",
      },
    };
    const branding = (extra: Record<string, unknown>) => ({
      template_id: "panaderia",
      ...extra,
    });

    it("la lista devuelve photo_quota (300 si la base no lo trae)", async () => {
      stubList([element(1, { photo_quota: 1400 }), element(2, {})]);
      const [a, b] = await listTenants(fakeEnv);
      expect(a?.photo_quota).toBe(1400);
      expect(b?.photo_quota).toBe(300);
    });

    it("exposes owner_name and the saved summary", async () => {
      stubList([
        element(1, {
          branding: branding({ owner_name: "Ana", alta_check: SUMMARY }),
        }),
      ]);
      const [t] = await listTenants(fakeEnv);
      expect(t!.owner_name).toBe("Ana");
      expect(t!.alta).toEqual(SUMMARY);
    });

    it("gives null for both when the tenant was never checked", async () => {
      stubList([element(1, { branding: branding({}) })]);
      const [t] = await listTenants(fakeEnv);
      expect(t!.owner_name).toBeNull();
      expect(t!.alta).toBeNull();
    });

    it("a malformed summary becomes null and the list still loads", async () => {
      stubList([
        element(1, { branding: branding({ alta_check: { missing: "x" } }) }),
        element(2),
      ]);
      const out = await listTenants(fakeEnv);
      expect(out).toHaveLength(2);
      expect(out[0]!.alta).toBeNull();
    });

    it("keeps the summary but drops an unknown first_issue", async () => {
      stubList([
        element(1, {
          branding: branding({
            alta_check: {
              ...SUMMARY,
              first_issue: { ...SUMMARY.first_issue, item: "nope" },
            },
          }),
        }),
      ]);
      const [t] = await listTenants(fakeEnv);
      expect(t!.alta).toEqual({ ...SUMMARY, first_issue: null });
    });
  });

  it("a tenant without integrations has null for each", async () => {
    stubList([element(1, { integrations: {} })]);
    const [t] = await listTenants(fakeEnv);
    expect(t).toMatchObject({
      site_url: null,
      telegram_ops_chat_id: null,
    });
  });

  it("flags in_grace for a tenant 4 days past due and not for one 6 days past due", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    stubList([
      element(1, { paid_until: new Date(NOW - 4 * DAY).toISOString() }),
      element(2, {
        paid_until: new Date(NOW - 6 * DAY).toISOString(),
        entitlements: {
          effective_status: "paused",
          messaging_enabled: false,
          web_rebuild_enabled: false,
          grace_days: 5,
        },
      }),
      element(3),
    ]);
    const [grace, past, current] = await listTenants(fakeEnv);
    expect(grace!.in_grace).toBe(true);
    expect(past!.in_grace).toBe(false);
    expect(past!.effective_status).toBe("paused");
    expect(current!.in_grace).toBe(false);
  });

  it("returns an empty list when there are no tenants", async () => {
    stubList([]);
    expect(await listTenants(fakeEnv)).toEqual([]);
  });

  it("throws on a database error", async () => {
    stubList([], 500);
    await expect(listTenants(fakeEnv)).rejects.toThrow(
      /tenants list failed \(500\)/,
    );
  });
});

describe("grace days come from the database, never assumed (DB-05)", () => {
  const NOW = Date.parse("2026-11-06T12:00:00.000Z");
  const DAY = 24 * 60 * 60 * 1000;

  function listWith(paidDaysAgo: number, entitlements: unknown) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json([
          {
            id: "00000000-0000-4000-8000-000000000001",
            slug: "n",
            name: "N",
            country_code: "EC",
            status: "active",
            paid_until: new Date(NOW - paidDaysAgo * DAY).toISOString(),
            order_channel: "telegram_ops",
            fulfillment_methods: "both",
            trial_days: 14,
            plan_days: 30,
            branding: {},
            integrations: {},
            entitlements,
          },
        ]),
      ),
    );
  }
  const ent = (grace_days: number | undefined) => ({
    effective_status: "active",
    messaging_enabled: true,
    web_rebuild_enabled: true,
    ...(grace_days === undefined ? {} : { grace_days }),
  });

  it("in_grace uses the grace_days the database returned (10 days: 8 days late is in grace)", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    listWith(8, ent(10));
    expect((await listTenants(fakeEnv))[0]!.in_grace).toBe(true);
    listWith(8, ent(5));
    expect((await listTenants(fakeEnv))[0]!.in_grace).toBe(false);
  });

  it("exposes the grace_days it received", async () => {
    listWith(0, ent(10));
    expect((await listTenants(fakeEnv))[0]!.grace_days).toBe(10);
  });

  it.each([
    ["grace_days missing", ent(undefined)],
    ["entitlements null", null],
    ["entitlements empty", {}],
  ])(
    "listTenants fails with invalid_entitlements when %s (no silent 5)",
    async (_n, e) => {
      listWith(0, e);
      await expect(listTenants(fakeEnv)).rejects.toThrow(
        "invalid_entitlements",
      );
    },
  );

  it("getTenant (through patchTenant) fails too when the function returns no grace_days", async () => {
    stubSupabase({ entitlements: ent(undefined) });
    await expect(patchTenant(fakeEnv, TENANT, { name: "X" })).rejects.toThrow(
      "invalid_entitlements",
    );
  });
});

describe("createTenant — platos de ejemplo", () => {
  const BASE = {
    slug: "casa-pepe",
    name: "Casa Pepe",
    country_code: "ES",
    order_channel: "telegram_ops" as const,
    fulfillment_methods: "pickup" as const,
    trial_days: 14,
  };

  function stubCreate(seedStatus = 200) {
    const calls: Call[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const u = String(url);
        const body = init?.body ? JSON.parse(String(init.body)) : null;
        calls.push({ method: init?.method ?? "GET", url: u, body });
        if (u.includes("/rpc/kitchen_seed_sample"))
          return new Response(seedStatus === 200 ? "null" : "boom", {
            status: seedStatus,
          });
        if (u.includes("/rpc/tenant_entitlements"))
          return Response.json({ ...VALID_ENTITLEMENTS });
        return Response.json([
          {
            id: TENANT,
            slug: BASE.slug,
            name: BASE.name,
            country_code: "ES",
            status: "trialing",
            paid_until: null,
            order_channel: "telegram_ops",
            fulfillment_methods: "pickup",
            trial_days: 14,
            plan_days: null,
            branding: {},
            tenant_integrations: [],
          },
        ]);
      }),
    );
    return calls;
  }
  const seedCalls = (calls: Call[]) =>
    calls.filter((c) => c.url.includes("/rpc/kitchen_seed_sample"));

  it("llama a kitchen_seed_sample con el id cuando template_id es restaurante", async () => {
    const calls = stubCreate();
    await createTenant(fakeEnv, { ...BASE, template_id: "restaurante" });
    const seeds = seedCalls(calls);
    expect(seeds).toHaveLength(1);
    expect(seeds[0]?.body).toEqual({ p_tenant: TENANT });
  });

  it("no la llama con otro template_id ni sin él", async () => {
    const calls = stubCreate();
    await createTenant(fakeEnv, { ...BASE, template_id: "panaderia" });
    await createTenant(fakeEnv, { ...BASE });
    expect(seedCalls(calls)).toHaveLength(0);
  });

  it("devuelve el negocio aunque falle (500) y registra el error", async () => {
    stubCreate(500);
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const out = await createTenant(fakeEnv, {
      ...BASE,
      template_id: "restaurante",
    });
    expect(out.id).toBe(TENANT);
    expect(err).toHaveBeenCalledWith(
      "kitchen_seed_sample failed",
      expect.anything(),
    );
    err.mockRestore();
  });
});
