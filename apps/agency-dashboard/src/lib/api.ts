import { uploadPhotoVariants } from "@local-saas-engine/core/photo-upload";
import type { PhotoWidth } from "@local-saas-engine/core/photo-variants";
import type { ProductInput } from "@local-saas-engine/core/product-input";
import type { PhotoFormat, R2Upload } from "@local-saas-engine/core/r2-upload";
import type { PublishViewLike } from "./publish-view";
import type { UsageView } from "./usage-view";

export type AgencyTenant = {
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
  template_id?: string | null;
  theme_id?: string | null;
  palette_id?: string | null;
  font_pair_id?: string | null;
  accent_override?: string | null;
  booking_mode?: string | null;
  provisioning_done?: number | null;
  provisioning_total?: number | null;
  telegram_ops_chat_id?: string | null;
  /** Tope de fotos del negocio (por defecto 300). */
  photo_quota?: number;
  /** Client's name (branding.owner_name), used in the Telegram message. */
  owner_name?: string | null;
  /** Last alta review; null or missing = never reviewed. */
  alta?: AltaSummary | null;
};

export type AltaStatus = "ok" | "warn" | "missing" | "waiting";
export type AltaStepId = "catalog" | "web" | "telegram" | "publish";
export type AltaItemId =
  | "catalog_ready"
  | "site_saved"
  | "turnstile"
  | "telegram"
  | "billing"
  | "site_live";
export type AltaItem = {
  id: AltaItemId;
  status: AltaStatus;
  reason?: string;
  data?: Record<string, unknown>;
};
export type AltaIssue = {
  step: AltaStepId;
  item: AltaItemId;
  status: "missing" | "warn";
  reason: string | null;
};
export type AltaSummary = {
  checked_at: string;
  missing: number;
  warn: number;
  first_issue: AltaIssue | null;
};
export type AltaView = {
  checked_at: string;
  missing: number;
  warn: number;
  steps: { id: AltaStepId; status: AltaStatus; items: AltaItem[] }[];
  context: {
    site_url: string | null;
    store_name: string;
    owner_name: string | null;
    paid_until: string | null;
  };
};

export type AgencyPlan = { id: string; name: string; days: number };
export type AgencyCountry = {
  code: string;
  currency: string;
  timezone: string;
  language: string;
};
export type AgencyPayment = {
  id: string;
  paid_at: string;
  days_added: number;
  paid_until_before: string | null;
  paid_until_after: string;
  reference: string | null;
  plan_name?: string;
};

export type VerticalMeta = {
  id: string;
  label: string;
  bookingMode: string;
  suggestedThemes: string[];
  nicheId: string;
};

type ProvisionStep = {
  id: string;
  label: string;
  status: string;
  updated_at?: string;
  note?: string;
};

export type ProvisioningPayload = {
  provisioning: {
    version: number;
    steps: ProvisionStep[];
  };
  progress: { done: number; total: number; pending: number; blocked: boolean };
  site_url: string | null;
  /** True once the owner's Telegram chat is saved for this business. */
  telegram_connected: boolean;
};

/** Same-origin `/api` via Pages Functions in prod; local Worker when `astro dev`. */
function apiBase(): string {
  const raw = import.meta.env.PUBLIC_AGENCY_API_URL;
  if (typeof raw === "string" && raw.trim() !== "") {
    return raw.replace(/\/$/, "");
  }
  if (import.meta.env.DEV) return "http://127.0.0.1:8787";
  return "/api";
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${apiBase()}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
  const data = (await res.json().catch(() => ({}))) as T & {
    error?: string;
    detail?: string;
    row?: number;
    field?: string;
  };
  if (!res.ok) {
    // `row` and `field` say where in an import the problem is (only some answers carry them).
    throw Object.assign(
      new Error(data.detail ?? data.error ?? `HTTP ${res.status}`),
      { row: data.row, field: data.field },
    );
  }
  return data;
}

export async function fetchHealth(): Promise<{
  ok: boolean;
  service?: string;
}> {
  return api("/health");
}

export async function fetchTenants(): Promise<AgencyTenant[]> {
  const data = await api<{ tenants: AgencyTenant[] }>("/tenants");
  return data.tenants ?? [];
}

export async function fetchCountries(): Promise<AgencyCountry[]> {
  const data = await api<{ countries: AgencyCountry[] }>("/countries");
  return data.countries ?? [];
}

export async function fetchPlans(): Promise<AgencyPlan[]> {
  const data = await api<{ plans: AgencyPlan[] }>("/plans");
  return data.plans ?? [];
}

export async function fetchVerticals(): Promise<{
  niches: { id: string; label: string }[];
  verticals: VerticalMeta[];
  themes: { id: string; label: string }[];
  bookingModes: string[];
}> {
  return api("/verticals");
}

export async function createTenant(
  body: Record<string, unknown>,
): Promise<AgencyTenant> {
  const data = await api<{ tenant: AgencyTenant }>("/tenants", {
    method: "POST",
    body: JSON.stringify(body),
  });
  return data.tenant;
}

export async function patchTenant(
  id: string,
  body: Record<string, unknown>,
): Promise<AgencyTenant> {
  const data = await api<{ tenant: AgencyTenant }>(`/tenants/${id}`, {
    method: "PATCH",
    body: JSON.stringify(body),
  });
  return data.tenant;
}

export async function fetchPayments(
  tenantId: string,
): Promise<AgencyPayment[]> {
  const data = await api<{ payments: AgencyPayment[] }>(
    `/tenants/${tenantId}/payments`,
  );
  return data.payments ?? [];
}

export async function registerPayment(
  tenantId: string,
  body: Record<string, unknown>,
): Promise<{ payment: AgencyPayment; tenant: AgencyTenant | null }> {
  return api(`/tenants/${tenantId}/payments`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function fetchProvisioning(
  tenantId: string,
): Promise<ProvisioningPayload> {
  return api(`/tenants/${tenantId}/provisioning`);
}

export async function advanceProvisioning(
  tenantId: string,
  body: Record<string, unknown>,
): Promise<ProvisioningPayload> {
  return api(`/tenants/${tenantId}/provisioning/advance`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export async function telegramStart(tenantId: string): Promise<{
  links: { personal: string; group: string };
  expires_at: string;
  provisioning: ProvisioningPayload;
}> {
  return api(`/tenants/${tenantId}/provisioning/telegram-start`, {
    method: "POST",
    body: JSON.stringify({}),
  });
}

/** Reviews the whole alta live and saves the summary. */
export async function checkAlta(tenantId: string): Promise<AltaView> {
  return api(`/tenants/${tenantId}/alta/check`, {
    method: "POST",
    body: JSON.stringify({}),
  });
}

/** Saves (done = true) or clears the manual antibot confirmation, then reviews again. */
export async function confirmAlta(
  tenantId: string,
  item: "turnstile",
  done: boolean,
): Promise<AltaView> {
  return api(`/tenants/${tenantId}/alta/confirm`, {
    method: "POST",
    body: JSON.stringify({ item, done }),
  });
}

/** Who enters the owner's panel for this business, and where. `email` is null without an owner. */
export type OwnerAccess = { email: string | null; panel_url: string };

export async function fetchOwnerAccess(tenantId: string): Promise<OwnerAccess> {
  return api(`/tenants/${encodeURIComponent(tenantId)}/owner`);
}

/** Gives the owner access to the panel (the API trims and lower-cases the email). */
export async function grantOwnerAccess(
  tenantId: string,
  email: string,
): Promise<{
  email: string;
  status: "linked" | "already_linked";
  panel_url: string;
}> {
  return api(`/tenants/${encodeURIComponent(tenantId)}/owner`, {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

/** Changes the owner's email: the previous one loses access to the panel. */
export async function changeOwnerEmail(
  tenantId: string,
  email: string,
): Promise<{
  email: string;
  status: "replaced" | "linked" | "already_linked";
  panel_url: string;
}> {
  return api(`/tenants/${encodeURIComponent(tenantId)}/owner`, {
    method: "PATCH",
    body: JSON.stringify({ email }),
  });
}

/** A product of a business as the inventory sheet shows it. */
export type AdminProduct = {
  sku: string;
  name: string;
  priceMinor: number;
  category: string | null;
  description: string;
  options: Record<string, string[]>;
  imageUrls: string[];
  active: boolean;
  stock: number | null;
  optionStock: Record<string, number> | null;
  salePriceMinor: number | null;
  lowStockAlert: number | null;
  imageColors: Record<string, string>;
  updatedAt: string;
};

type ImportRowResult = {
  row: number;
  sku?: string;
  status: "created" | "updated" | "unchanged" | "error";
  error?: string;
};

export type ImportResult = {
  status: "ok" | "rejected";
  dry_run: boolean;
  counts: { created: number; updated: number; unchanged: number };
  rows: ImportRowResult[];
};

/** An API error that names the row (and maybe the field) of an import that caused it. */
export type RowError = Error & { row?: number; field?: string };

export async function fetchTenantCatalog(
  tenantId: string,
): Promise<{ products: AdminProduct[] }> {
  return api(`/tenants/${encodeURIComponent(tenantId)}/catalog`);
}

/** Saves the rows (up to 200) all or nothing; with `dryRun` it only checks them. */
export async function importCatalog(
  tenantId: string,
  rows: ProductInput[],
  dryRun: boolean,
): Promise<ImportResult> {
  return api(`/tenants/${encodeURIComponent(tenantId)}/catalog/import`, {
    method: "POST",
    body: JSON.stringify({ rows, dryRun }),
  });
}

/** Deletes the products (up to 200); the ones with orders are hidden instead. */
export async function deleteProducts(
  tenantId: string,
  skus: string[],
): Promise<{ deleted: number; archived: number; not_found: number }> {
  return api(`/tenants/${encodeURIComponent(tenantId)}/catalog/delete`, {
    method: "POST",
    body: JSON.stringify({ skus }),
  });
}

/** What deleting a business would lose, in numbers (for the confirmation). */
export type DeleteSummary = {
  name: string;
  slug: string;
  status: string;
  products: number;
  photos: number;
  orders: number;
  payments: number;
};

export type DeleteTenantResult = {
  deleted: true;
  photos_removed: number;
  owner_access: "removed" | "kept" | "none";
  address: "queued" | "none" | "failed";
};

export async function fetchDeleteSummary(
  tenantId: string,
): Promise<DeleteSummary> {
  return api(`/tenants/${encodeURIComponent(tenantId)}/delete-summary`);
}

/** Ficha de solo lectura de un restaurante: el mes actual y la última entrada del dueño. */
export type RestaurantCard = {
  soldMinor: number;
  earnedMinor: number;
  reservations: number;
  currency: string;
  lastSeenAt: string | null;
};

export async function fetchRestaurantCard(
  tenantId: string,
): Promise<RestaurantCard> {
  return api(`/tenants/${encodeURIComponent(tenantId)}/restaurant`);
}

/** Deletes the business for good; `confirm` is the exact name the person typed. */
export async function deleteTenant(
  tenantId: string,
  confirm: string,
): Promise<DeleteTenantResult> {
  return api(`/tenants/${encodeURIComponent(tenantId)}`, {
    method: "DELETE",
    body: JSON.stringify({ confirm }),
  });
}

/** Three signed uploads to R2 (400, 800 and 1600 px) for one photo; `publicUrl` is the 800 one. */
export async function requestR2PhotoUpload(
  tenantId: string,
  sizes: Record<PhotoWidth, number>,
  format: PhotoFormat,
): Promise<R2Upload> {
  return api(`/tenants/${encodeURIComponent(tenantId)}/catalog/photo-upload`, {
    method: "POST",
    body: JSON.stringify({
      sizes: { "400": sizes[400], "800": sizes[800], "1600": sizes[1600] },
      format,
    }),
  });
}

/** Shrinks one photo to three sizes, uploads them to R2 and gives back the 800 px address. */
export function uploadCatalogPhoto(
  tenantId: string,
  file: File | Blob,
): Promise<string> {
  return uploadPhotoVariants(file, (body) =>
    requestR2PhotoUpload(tenantId, body.sizes, body.format),
  );
}

export type PublishView = PublishViewLike;

export type PublishSummaryItem = {
  tenant_id: string;
  pending: boolean;
  run_status: string | null;
};

export async function fetchPublish(tenantId: string): Promise<PublishView> {
  return api(`/tenants/${tenantId}/publish`);
}

export async function startPublish(tenantId: string): Promise<PublishView> {
  return api(`/tenants/${tenantId}/publish`, {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export type StoreDomainResult = {
  site_url: string;
  publish: PublishView | null;
  /** Código si publicar quedó bloqueado (la dirección sí queda guardada). */
  publish_error: string | null;
};

export async function setStoreDomain(
  tenantId: string,
  label: string,
): Promise<StoreDomainResult> {
  return api(`/tenants/${encodeURIComponent(tenantId)}/domain`, {
    method: "POST",
    body: JSON.stringify({ label }),
  });
}

/** Peso de cada negocio y de todo el proyecto (solo lectura; el servidor lo guarda 1 minuto). */
export async function fetchUsage(): Promise<UsageView> {
  return api("/usage");
}

export async function fetchPublishSummary(): Promise<PublishSummaryItem[]> {
  const data = await api<{ items: PublishSummaryItem[] }>("/publish/summary");
  return data.items ?? [];
}

export type ProvisionQueueItem = {
  tenant_id: string;
  slug: string;
  name: string;
  progress: { done: number; total: number; pending: number; blocked: boolean };
  next_pending: string | null;
};

export async function fetchProvisioningQueue(): Promise<ProvisionQueueItem[]> {
  const data = await api<{ queue: ProvisionQueueItem[] }>(
    "/provisioning/queue",
  );
  return data.queue ?? [];
}

export async function broadcastDryRun(): Promise<{
  dry_run: boolean;
  eligible: number;
  missing_chat: number;
  tenants: { id: string; slug: string; ready: boolean }[];
}> {
  return api("/broadcast/dry-run", { method: "POST", body: "{}" });
}
