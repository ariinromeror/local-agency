import { mergeBranding } from "./branding.js";
import {
  integrationsFromRows,
  setIntegrations,
  siteOriginFromInput,
  type Integrations,
} from "./integrations.js";
import type { AgencyApiEnv } from "./env.js";
import { supabaseFetch } from "./supabase.js";
import { badRequest, notFound } from "./http-errors.js";

type StepStatus = "pending" | "done" | "manual" | "skipped" | "error";

type ProvisionStepId =
  | "telegram_link"
  | "telegram_chat_id"
  | "site_url"
  | "pages_rebuild"
  | "manuals_sent"
  | "broadcast_ready";

type ProvisionStep = {
  id: ProvisionStepId;
  label: string;
  status: StepStatus;
  updated_at?: string;
  note?: string;
};

export type ProvisioningState = {
  version: 1;
  created_at: string;
  updated_at: string;
  steps: ProvisionStep[];
  last_error?: string;
};

/** What the checklist endpoints answer: the checklist plus what the CRM needs to draw it. */
export type ProvisioningView = {
  provisioning: ProvisioningState;
  progress: ReturnType<typeof provisioningProgress>;
  site_url: string | null;
  telegram_connected: boolean;
};

/** Steps of checklists saved before B4: ignored when reading, never written again. */
const REMOVED_STEP_IDS: readonly string[] = ["sheet_clone", "sheet_seed"];

/** The steps of a saved checklist without the removed ones (the list of businesses counts them too). */
export function activeSteps<T extends { id?: unknown }>(steps: T[]): T[] {
  return steps.filter(
    (s) => typeof s.id !== "string" || !REMOVED_STEP_IDS.includes(s.id),
  );
}

const STEP_DEFS: { id: ProvisionStepId; label: string }[] = [
  { id: "telegram_link", label: "Deep link bot Telegram" },
  { id: "telegram_chat_id", label: "Guardar chat_id del dueño" },
  { id: "site_url", label: "URL web Pages" },
  { id: "pages_rebuild", label: "Rebuild / deploy Pages" },
  { id: "manuals_sent", label: "Manuales cliente (PDF/HTML)" },
  { id: "broadcast_ready", label: "Listo para broadcast ops" },
];

export function createInitialProvisioning(): ProvisioningState {
  const now = new Date().toISOString();
  return {
    version: 1,
    created_at: now,
    updated_at: now,
    steps: STEP_DEFS.map((d) => ({
      id: d.id,
      label: d.label,
      status: "pending" as StepStatus,
    })),
  };
}

export function parseProvisioning(raw: unknown): ProvisioningState | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  if (p.version !== 1 || !Array.isArray(p.steps)) return null;
  return {
    ...(raw as ProvisioningState),
    steps: activeSteps((raw as ProvisioningState).steps),
  };
}

export function provisioningProgress(state: ProvisioningState): {
  done: number;
  total: number;
  pending: number;
  blocked: boolean;
} {
  const total = state.steps.length;
  const done = state.steps.filter(
    (s) =>
      s.status === "done" || s.status === "skipped" || s.status === "manual",
  ).length;
  const pending = state.steps.filter((s) => s.status === "pending").length;
  const blocked = state.steps.some((s) => s.status === "error");
  return { done, total, pending, blocked };
}

async function readBranding(
  env: AgencyApiEnv,
  tenantId: string,
): Promise<{
  branding: Record<string, unknown>;
  integrations: Integrations;
} | null> {
  const res = await supabaseFetch(
    env,
    `/rest/v1/tenants?id=eq.${encodeURIComponent(tenantId)}&select=id,branding,tenant_integrations(kind,external_id)`,
    { method: "GET" },
  );
  if (!res.ok) throw new Error(`provisioning read failed (${res.status})`);
  const rows = (await res.json()) as {
    id: string;
    branding: Record<string, unknown> | null;
    tenant_integrations?: { kind: string; external_id: string }[];
  }[];
  const row = rows[0];
  if (!row) return null;
  return {
    branding: row.branding ?? {},
    integrations: integrationsFromRows(row.tenant_integrations),
  };
}

export async function getProvisioning(
  env: AgencyApiEnv,
  tenantId: string,
): Promise<ProvisioningView | null> {
  const packed = await readBranding(env, tenantId);
  if (!packed) return null;
  const { branding, integrations } = packed;
  let state = parseProvisioning(branding.provisioning);
  if (!state) {
    state = createInitialProvisioning();
    await mergeBranding(env, tenantId, { provisioning: state });
  }
  return {
    provisioning: state,
    progress: provisioningProgress(state),
    site_url: integrations.site_url,
    telegram_connected: integrations.telegram_ops_chat_id !== null,
  };
}

export type AdvanceInput = {
  step: ProvisionStepId;
  status: StepStatus;
  note?: string;
  site_url?: string;
  telegram_chat_id?: string;
};

export function parseAdvance(body: unknown): AdvanceInput {
  if (!body || typeof body !== "object") throw badRequest("invalid_body");
  const b = body as Record<string, unknown>;
  const step = b.step;
  const status = b.status;
  const ids = STEP_DEFS.map((d) => d.id);
  if (typeof step !== "string" || !ids.includes(step as ProvisionStepId)) {
    throw badRequest("invalid_step");
  }
  if (
    status !== "pending" &&
    status !== "done" &&
    status !== "manual" &&
    status !== "skipped" &&
    status !== "error"
  ) {
    throw badRequest("invalid_status");
  }
  const out: AdvanceInput = {
    step: step as ProvisionStepId,
    status,
  };
  if (typeof b.note === "string") out.note = b.note.slice(0, 400);
  if (typeof b.site_url === "string") {
    if (b.site_url.trim() === "") {
      out.site_url = "";
    } else {
      const origin = siteOriginFromInput(b.site_url);
      if (origin === null) throw badRequest("invalid_site_url");
      out.site_url = origin;
    }
  }
  if (typeof b.telegram_chat_id === "string") {
    const c = b.telegram_chat_id.trim();
    if (c !== "" && !/^-?\d{5,20}$/.test(c))
      throw badRequest("invalid_telegram_chat_id");
    out.telegram_chat_id = c;
  }
  return out;
}

export async function advanceProvisioning(
  env: AgencyApiEnv,
  tenantId: string,
  input: AdvanceInput,
): Promise<ProvisioningView> {
  const packed = await readBranding(env, tenantId);
  if (!packed) throw notFound("tenant_not_found");
  const { branding } = packed;
  let state =
    parseProvisioning(branding.provisioning) ?? createInitialProvisioning();
  const now = new Date().toISOString();
  state = {
    ...state,
    updated_at: now,
    steps: state.steps.map((s) =>
      s.id === input.step
        ? {
            ...s,
            status: input.status,
            updated_at: now,
            ...(input.note ? { note: input.note } : {}),
          }
        : s,
    ),
  };

  // Identifiers go to tenant_integrations first: if the database says one is already used by
  // another business, the checklist is left untouched. Empty values never clear anything here.
  await setIntegrations(env, tenantId, {
    site_url: input.site_url || undefined,
    telegram_ops_chat_id: input.telegram_chat_id || undefined,
  });

  // The checklist is the only thing left in branding for this flow.
  await mergeBranding(env, tenantId, { provisioning: state });
  const result = await getProvisioning(env, tenantId);
  if (!result) throw notFound("tenant_not_found");
  return result;
}

export async function listProvisioningQueue(env: AgencyApiEnv): Promise<
  {
    tenant_id: string;
    slug: string;
    name: string;
    progress: ReturnType<typeof provisioningProgress>;
    next_pending: string | null;
  }[]
> {
  const res = await supabaseFetch(
    env,
    "/rest/v1/tenants?select=id,slug,name,branding&order=slug.asc",
    { method: "GET" },
  );
  if (!res.ok) throw new Error(`queue list failed (${res.status})`);
  const rows = (await res.json()) as {
    id: string;
    slug: string;
    name: string;
    branding: Record<string, unknown> | null;
  }[];
  return rows.map((row) => {
    const state =
      parseProvisioning(row.branding?.provisioning) ??
      createInitialProvisioning();
    const progress = provisioningProgress(state);
    const next = state.steps.find((s) => s.status === "pending");
    return {
      tenant_id: row.id,
      slug: row.slug,
      name: row.name,
      progress,
      next_pending: next?.id ?? null,
    };
  });
}

export async function broadcastDryRun(env: AgencyApiEnv): Promise<{
  eligible: number;
  missing_chat: number;
  tenants: { id: string; slug: string; ready: boolean }[];
}> {
  const res = await supabaseFetch(
    env,
    "/rest/v1/tenants?select=id,slug,status,tenant_integrations(kind,external_id)&order=slug.asc",
    { method: "GET" },
  );
  if (!res.ok) throw new Error(`broadcast list failed (${res.status})`);
  const rows = (await res.json()) as {
    id: string;
    slug: string;
    status: string;
    tenant_integrations?: { kind: string; external_id: string }[];
  }[];
  const tenants = rows
    .filter((r) => r.status === "active" || r.status === "trialing")
    .map((r) => {
      const chat = integrationsFromRows(
        r.tenant_integrations,
      ).telegram_ops_chat_id;
      const ready = chat !== null && /^-?\d{5,20}$/.test(chat);
      return { id: r.id, slug: r.slug, ready };
    });
  return {
    eligible: tenants.filter((t) => t.ready).length,
    missing_chat: tenants.filter((t) => !t.ready).length,
    tenants,
  };
}
