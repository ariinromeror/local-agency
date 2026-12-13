import {
  isKnownAccent,
  isKnownFontPair,
  isKnownPalette,
} from "@local-saas-engine/core/store-looks";
import { parseAltaSummary, type AltaSummary } from "./alta-types.js";
import { mergeBranding } from "./branding.js";
import type { AgencyApiEnv } from "./env.js";
import {
  integrationsFromObject,
  integrationsFromRows,
  setIntegrations,
  siteOriginFromInput,
  type Integrations,
} from "./integrations.js";
import { activeSteps, createInitialProvisioning } from "./provisioning.js";
import { supabaseFetch } from "./supabase.js";
import {
  bookingModeForTemplate,
  isKnownTemplate,
  isKnownTheme,
} from "./verticals.js";
import { badRequest, notFound } from "./http-errors.js";

export type TenantListRow = {
  id: string;
  slug: string;
  name: string;
  country_code: string;
  status: string;
  paid_until: string | null;
  order_channel: string;
  fulfillment_methods: string;
  trial_days: number;
  plan_days: number | null;
  effective_status: string;
  messaging_enabled: boolean;
  web_rebuild_enabled: boolean;
  grace_days: number;
  in_grace: boolean;
  site_url: string | null;
  template_id: string | null;
  theme_id: string | null;
  /** Elección de la tienda, guardada en branding (solo ids de la lista cerrada). */
  palette_id: string | null;
  font_pair_id: string | null;
  accent_override: string | null;
  booking_mode: string | null;
  /** Client's name, saved in branding.owner_name (used in the Telegram message). */
  owner_name: string | null;
  /** Last alta review saved in branding.alta_check; null if never reviewed. */
  alta: AltaSummary | null;
  provisioning_done: number | null;
  provisioning_total: number | null;
  telegram_ops_chat_id: string | null;
  /** Tope de fotos del negocio (por defecto 300); lo cambia el CRM. */
  photo_quota: number;
};

type TenantDbRow = {
  id: string;
  slug: string;
  name: string;
  country_code: string;
  status: string;
  paid_until: string | null;
  order_channel: string;
  fulfillment_methods: string;
  trial_days: number;
  plan_days: number | null;
  /** Absent only if the database is older than the migration that added it. */
  photo_quota?: number;
  branding: Record<string, unknown> | null;
  /** Embedded by PostgREST on direct reads (get). */
  tenant_integrations?: { kind: string; external_id: string }[];
  /** Returned by tenants_with_entitlements() on the list. */
  integrations?: Record<string, unknown> | null;
};

type EntitlementsJson = {
  effective_status?: string;
  messaging_enabled?: boolean;
  web_rebuild_enabled?: boolean;
  grace_days?: number;
};

export type CreateTenantInput = {
  slug: string;
  name: string;
  country_code: string;
  order_channel: "telegram_ops" | "whatsapp_cloud";
  fulfillment_methods: "pickup" | "delivery" | "both";
  trial_days: number;
  /** Vertical seed id from packages/templates (ADR-016). */
  template_id?: string;
  /** Theme token id from packages/templates/themes (ADR-016). */
  theme_id?: string;
  palette_id?: string;
  font_pair_id?: string;
  accent_override?: string;
  /** Optional override; defaults from template catalog. */
  booking_mode?: string;
};

export type PatchTenantInput = {
  name?: string;
  status?: "trialing" | "active" | "paused" | "canceled";
  order_channel?: "telegram_ops" | "whatsapp_cloud";
  fulfillment_methods?: "pickup" | "delivery" | "both";
  site_url?: string | null;
  /** Theme token id from packages/templates/themes; saved in branding. */
  theme_id?: string;
  /** Look ids saved in branding; null removes the key. */
  palette_id?: string | null;
  font_pair_id?: string | null;
  accent_override?: string | null;
  /** Client's name, saved in branding.owner_name; null removes it. */
  owner_name?: string | null;
  /** Tope de fotos del negocio: entero de 0 a 5000. */
  photo_quota?: number;
};

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

async function fetchEntitlements(
  env: AgencyApiEnv,
  tenantId: string,
): Promise<EntitlementsJson> {
  const res = await supabaseFetch(env, "/rest/v1/rpc/tenant_entitlements", {
    method: "POST",
    body: JSON.stringify({ p_tenant_id: tenantId }),
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(
      `tenant_entitlements failed (${res.status}): ${detail.slice(0, 200)}`,
    );
  }
  return (await res.json()) as EntitlementsJson;
}

function brandingString(
  branding: Record<string, unknown> | null,
  key: string,
): string | null {
  if (!branding) return null;
  const v = branding[key];
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
}

/** Create: blank = not set; otherwise must be a known id. */
function createLookId(
  value: unknown,
  isKnown: (id: string) => boolean,
  error: string,
): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw badRequest(error);
  const id = value.trim();
  if (id === "") return undefined;
  if (!isKnown(id)) throw badRequest(error);
  return id;
}

/** Patch: undefined = untouched; blank or null = remove (null); otherwise a known id. */
function patchLookId(
  value: unknown,
  isKnown: (id: string) => boolean,
  error: string,
): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "string") throw badRequest(error);
  const id = value.trim();
  if (id === "") return null;
  if (!isKnown(id)) throw badRequest(error);
  return id;
}

function enrich(
  row: TenantDbRow,
  ent: EntitlementsJson,
  integrations: Integrations,
): TenantListRow {
  // The grace period lives in ONE place, billing_grace_days() in the database. Never assume
  // a default here: a wrong guess would show "in grace" while the catalog is already hidden.
  if (typeof ent.grace_days !== "number") {
    throw new Error("invalid_entitlements");
  }
  const grace = ent.grace_days;
  const effective = ent.effective_status ?? row.status;
  const messaging = ent.messaging_enabled === true;
  let inGrace = false;
  if (row.paid_until) {
    const paidMs = Date.parse(row.paid_until);
    if (!Number.isNaN(paidMs)) {
      const now = Date.now();
      const graceEnd = paidMs + grace * 24 * 60 * 60 * 1000;
      inGrace = now > paidMs && now <= graceEnd;
    }
  }
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    country_code: row.country_code,
    status: row.status,
    paid_until: row.paid_until,
    order_channel: row.order_channel,
    fulfillment_methods: row.fulfillment_methods,
    trial_days: row.trial_days,
    plan_days: row.plan_days,
    effective_status: effective,
    messaging_enabled: messaging,
    web_rebuild_enabled: ent.web_rebuild_enabled === true,
    grace_days: grace,
    in_grace: inGrace,
    site_url: integrations.site_url,
    template_id: brandingString(row.branding, "template_id"),
    theme_id: brandingString(row.branding, "theme_id"),
    palette_id: brandingString(row.branding, "palette_id"),
    font_pair_id: brandingString(row.branding, "font_pair_id"),
    accent_override: brandingString(row.branding, "accent_override"),
    booking_mode: brandingString(row.branding, "booking_mode"),
    owner_name: brandingString(row.branding, "owner_name"),
    alta: parseAltaSummary(row.branding?.alta_check),
    provisioning_done: (() => {
      const p = row.branding?.provisioning as
        { steps?: { id?: string; status: string }[] } | undefined;
      if (!p?.steps) return null;
      return activeSteps(p.steps).filter(
        (s) =>
          s.status === "done" ||
          s.status === "skipped" ||
          s.status === "manual",
      ).length;
    })(),
    provisioning_total: (() => {
      const p = row.branding?.provisioning as
        { steps?: { id?: string }[] } | undefined;
      return p?.steps ? activeSteps(p.steps).length : null;
    })(),
    telegram_ops_chat_id: integrations.telegram_ops_chat_id,
    photo_quota: typeof row.photo_quota === "number" ? row.photo_quota : 300,
  };
}

const SELECT =
  "select=id,slug,name,country_code,status,paid_until,order_channel,fulfillment_methods,trial_days,plan_days,photo_quota,branding,tenant_integrations(kind,external_id)&order=slug.asc";

async function mapRows(
  env: AgencyApiEnv,
  rows: TenantDbRow[],
): Promise<TenantListRow[]> {
  const out: TenantListRow[] = [];
  for (const row of rows) {
    const ent = await fetchEntitlements(env, row.id);
    out.push(enrich(row, ent, integrationsFromRows(row.tenant_integrations)));
  }
  return out;
}

/**
 * One request for the whole list: the database function returns every tenant with its
 * entitlements already computed (before, it was one extra request per tenant; audit AR-05).
 */
export async function listTenants(env: AgencyApiEnv): Promise<TenantListRow[]> {
  const res = await supabaseFetch(
    env,
    "/rest/v1/rpc/tenants_with_entitlements",
    { method: "POST", body: "{}" },
  );
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(
      `tenants list failed (${res.status}): ${detail.slice(0, 200)}`,
    );
  }
  const items = (await res.json()) as (TenantDbRow & {
    entitlements: EntitlementsJson | null;
  })[];
  return items.map(({ entitlements, ...row }) =>
    enrich(row, entitlements ?? {}, integrationsFromObject(row.integrations)),
  );
}

export async function getTenant(
  env: AgencyApiEnv,
  id: string,
): Promise<TenantListRow | null> {
  const res = await supabaseFetch(
    env,
    `/rest/v1/tenants?id=eq.${encodeURIComponent(id)}&${SELECT}`,
    { method: "GET" },
  );
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(
      `tenant get failed (${res.status}): ${detail.slice(0, 200)}`,
    );
  }
  const rows = (await res.json()) as TenantDbRow[];
  if (rows.length === 0) return null;
  const mapped = await mapRows(env, rows);
  return mapped[0] ?? null;
}

export function parseCreateTenant(body: unknown): CreateTenantInput {
  if (!body || typeof body !== "object") throw badRequest("invalid_body");
  const b = body as Record<string, unknown>;
  const slug = typeof b.slug === "string" ? b.slug.trim().toLowerCase() : "";
  const name = typeof b.name === "string" ? b.name.trim() : "";
  const country_code =
    typeof b.country_code === "string"
      ? b.country_code.trim().toUpperCase()
      : "";
  const order_channel =
    b.order_channel === "whatsapp_cloud" ? "whatsapp_cloud" : "telegram_ops";
  const fulfillment_methods =
    b.fulfillment_methods === "pickup" || b.fulfillment_methods === "delivery"
      ? b.fulfillment_methods
      : "both";
  const trial_days =
    typeof b.trial_days === "number" &&
    Number.isInteger(b.trial_days) &&
    b.trial_days > 0
      ? b.trial_days
      : 14;
  if (!SLUG_RE.test(slug) || slug.length > 64) throw badRequest("invalid_slug");
  if (name.length < 2 || name.length > 120) throw badRequest("invalid_name");
  if (!/^[A-Z]{2}$/.test(country_code))
    throw badRequest("invalid_country_code");
  const template_id =
    typeof b.template_id === "string" &&
    /^[a-z0-9_]{2,40}$/.test(b.template_id.trim())
      ? b.template_id.trim()
      : undefined;
  if (template_id && !isKnownTemplate(template_id)) {
    throw badRequest("invalid_template_id");
  }
  // A blank value means "no theme chosen"; anything else must be a theme that exists.
  const themeInput = typeof b.theme_id === "string" ? b.theme_id.trim() : "";
  if (themeInput !== "" && !isKnownTheme(themeInput)) {
    throw badRequest("invalid_theme_id");
  }
  const theme_id = themeInput !== "" ? themeInput : undefined;
  const palette_id = createLookId(
    b.palette_id,
    isKnownPalette,
    "invalid_palette_id",
  );
  const font_pair_id = createLookId(
    b.font_pair_id,
    isKnownFontPair,
    "invalid_font_pair_id",
  );
  const accent_override = createLookId(
    b.accent_override,
    isKnownAccent,
    "invalid_accent_id",
  );
  const booking_mode =
    b.booking_mode === "order" ||
    b.booking_mode === "appointment" ||
    b.booking_mode === "hybrid" ||
    b.booking_mode === "async_request"
      ? b.booking_mode
      : undefined;
  const out: CreateTenantInput = {
    slug,
    name,
    country_code,
    order_channel,
    fulfillment_methods,
    trial_days,
  };
  if (template_id) out.template_id = template_id;
  if (theme_id) out.theme_id = theme_id;
  if (palette_id) out.palette_id = palette_id;
  if (font_pair_id) out.font_pair_id = font_pair_id;
  if (accent_override) out.accent_override = accent_override;
  if (booking_mode) out.booking_mode = booking_mode;
  return out;
}

export async function createTenant(
  env: AgencyApiEnv,
  input: CreateTenantInput,
): Promise<TenantListRow> {
  const paidUntil = new Date(
    Date.now() + input.trial_days * 24 * 60 * 60 * 1000,
  ).toISOString();
  const booking_mode =
    input.booking_mode ?? bookingModeForTemplate(input.template_id);
  const provisioning = createInitialProvisioning();
  const res = await supabaseFetch(env, "/rest/v1/tenants", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({
      slug: input.slug,
      name: input.name,
      country_code: input.country_code,
      status: "trialing",
      order_channel: input.order_channel,
      fulfillment_methods: input.fulfillment_methods,
      trial_days: input.trial_days,
      paid_until: paidUntil,
      branding: {
        ...(input.template_id ? { template_id: input.template_id } : {}),
        ...(input.theme_id ? { theme_id: input.theme_id } : {}),
        ...(input.palette_id ? { palette_id: input.palette_id } : {}),
        ...(input.font_pair_id ? { font_pair_id: input.font_pair_id } : {}),
        ...(input.accent_override
          ? { accent_override: input.accent_override }
          : {}),
        booking_mode,
        provisioning,
      },
    }),
  });
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(
      `tenant create failed (${res.status}): ${detail.slice(0, 240)}`,
    );
  }
  const rows = (await res.json()) as TenantDbRow[];
  const row = rows[0];
  if (!row) throw new Error("tenant create returned empty");
  if (input.template_id === "restaurante") {
    // Sample dishes are a nicety: if they fail, the business is still created.
    try {
      const seed = await supabaseFetch(
        env,
        "/rest/v1/rpc/kitchen_seed_sample",
        {
          method: "POST",
          body: JSON.stringify({ p_tenant: row.id }),
        },
      );
      if (!seed.ok) {
        console.error("kitchen_seed_sample failed", {
          status: seed.status,
          detail: (await seed.text()).slice(0, 200),
        });
      }
    } catch (e) {
      console.error("kitchen_seed_sample failed", e);
    }
  }
  const ent = await fetchEntitlements(env, row.id);
  return enrich(row, ent, integrationsFromRows(row.tenant_integrations));
}

export function parsePatchTenant(body: unknown): PatchTenantInput {
  if (!body || typeof body !== "object") throw badRequest("invalid_body");
  const b = body as Record<string, unknown>;
  const out: PatchTenantInput = {};
  if (typeof b.name === "string") {
    const name = b.name.trim();
    if (name.length < 2 || name.length > 120) throw badRequest("invalid_name");
    out.name = name;
  }
  if (
    b.status === "trialing" ||
    b.status === "active" ||
    b.status === "paused" ||
    b.status === "canceled"
  ) {
    out.status = b.status;
  }
  if (
    b.order_channel === "telegram_ops" ||
    b.order_channel === "whatsapp_cloud"
  ) {
    out.order_channel = b.order_channel;
  }
  if (
    b.fulfillment_methods === "pickup" ||
    b.fulfillment_methods === "delivery" ||
    b.fulfillment_methods === "both"
  ) {
    out.fulfillment_methods = b.fulfillment_methods;
  }
  if (b.site_url === null) out.site_url = null;
  if (typeof b.site_url === "string") {
    if (b.site_url.trim() === "") {
      out.site_url = null;
    } else {
      const origin = siteOriginFromInput(b.site_url);
      if (origin === null) throw badRequest("invalid_site_url");
      out.site_url = origin;
    }
  }
  if (typeof b.theme_id === "string") {
    const theme = b.theme_id.trim();
    if (!isKnownTheme(theme)) throw badRequest("invalid_theme_id");
    out.theme_id = theme;
  }
  const palette = patchLookId(
    b.palette_id,
    isKnownPalette,
    "invalid_palette_id",
  );
  if (palette !== undefined) out.palette_id = palette;
  const fontPair = patchLookId(
    b.font_pair_id,
    isKnownFontPair,
    "invalid_font_pair_id",
  );
  if (fontPair !== undefined) out.font_pair_id = fontPair;
  const accent = patchLookId(
    b.accent_override,
    isKnownAccent,
    "invalid_accent_id",
  );
  if (accent !== undefined) out.accent_override = accent;
  if (b.owner_name === null) out.owner_name = null;
  if (typeof b.owner_name === "string") {
    const owner = b.owner_name.trim();
    if (owner.length > 80 || /[<>]/.test(owner)) {
      throw badRequest("invalid_owner_name");
    }
    out.owner_name = owner === "" ? null : owner;
  }
  if (b.photo_quota !== undefined) {
    const q = b.photo_quota;
    if (typeof q !== "number" || !Number.isInteger(q) || q < 0 || q > 5000) {
      throw badRequest("invalid_photo_quota");
    }
    out.photo_quota = q;
  }
  if (Object.keys(out).length === 0) throw badRequest("empty_patch");
  return out;
}

export async function patchTenant(
  env: AgencyApiEnv,
  id: string,
  input: PatchTenantInput,
): Promise<TenantListRow> {
  // Integrations first: the database rejects a value already used by another business
  // (unique constraint), and then nothing else has been written yet.
  await setIntegrations(env, id, {
    site_url: input.site_url,
  });

  // Real columns: one UPDATE with only those columns.
  const columns: Record<string, unknown> = {};
  if (input.name !== undefined) columns.name = input.name;
  if (input.status !== undefined) columns.status = input.status;
  if (input.order_channel !== undefined) {
    columns.order_channel = input.order_channel;
  }
  if (input.fulfillment_methods !== undefined) {
    columns.fulfillment_methods = input.fulfillment_methods;
  }
  if (input.photo_quota !== undefined) columns.photo_quota = input.photo_quota;
  if (Object.keys(columns).length > 0) {
    const res = await supabaseFetch(
      env,
      `/rest/v1/tenants?id=eq.${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify({
          ...columns,
          updated_at: new Date().toISOString(),
        }),
      },
    );
    if (!res.ok) {
      const detail = await res.text();
      throw new Error(
        `tenant patch failed (${res.status}): ${detail.slice(0, 240)}`,
      );
    }
    if (((await res.json()) as unknown[]).length === 0) {
      throw notFound("tenant_not_found");
    }
  }

  // Theme and client name live in branding: change only those keys, in ONE atomic call
  // (never rewrite the whole jsonb).
  const brandingPatch: Record<string, unknown> = {};
  const brandingRemove: string[] = [];
  if (input.theme_id !== undefined) brandingPatch.theme_id = input.theme_id;
  for (const key of [
    "palette_id",
    "font_pair_id",
    "accent_override",
  ] as const) {
    const value = input[key];
    if (value === null) brandingRemove.push(key);
    else if (value !== undefined) brandingPatch[key] = value;
  }
  if (input.owner_name === null) brandingRemove.push("owner_name");
  else if (input.owner_name !== undefined) {
    brandingPatch.owner_name = input.owner_name;
  }
  if (Object.keys(brandingPatch).length + brandingRemove.length > 0) {
    await mergeBranding(env, id, brandingPatch, brandingRemove);
  }

  const tenant = await getTenant(env, id);
  if (!tenant) throw notFound("tenant_not_found");
  return tenant;
}
