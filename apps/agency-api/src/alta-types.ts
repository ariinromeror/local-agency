/**
 * Shared types of the alta semaphore (one light per piece of the store setup).
 * Lives apart from alta.ts because tenants.ts (the list) uses it too and alta.ts imports tenants.ts.
 */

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

/** What is saved in branding.alta_check after each review. */
export type AltaSummary = {
  checked_at: string;
  missing: number;
  warn: number;
  first_issue: AltaIssue | null;
};

export const ALTA_STEPS: readonly {
  id: AltaStepId;
  items: readonly AltaItemId[];
}[] = [
  { id: "catalog", items: ["catalog_ready"] },
  { id: "web", items: ["site_saved", "turnstile"] },
  { id: "telegram", items: ["telegram"] },
  { id: "publish", items: ["billing", "site_live"] },
];

function isCount(v: unknown): v is number {
  return typeof v === "number" && Number.isInteger(v) && v >= 0;
}

function parseIssue(raw: unknown): AltaIssue | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const step = ALTA_STEPS.find((s) => s.id === r.step);
  if (!step) return null;
  const item = step.items.find((i) => i === r.item);
  if (!item) return null;
  if (r.status !== "missing" && r.status !== "warn") return null;
  return {
    step: step.id,
    item,
    status: r.status,
    reason: typeof r.reason === "string" ? r.reason : null,
  };
}

/**
 * Reads branding.alta_check defensively: it was written by an earlier version or by hand.
 * Returns null unless the date and the two counts are valid; a broken first_issue becomes null.
 */
export function parseAltaSummary(raw: unknown): AltaSummary | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.checked_at !== "string") return null;
  if (Number.isNaN(Date.parse(r.checked_at))) return null;
  if (!isCount(r.missing) || !isCount(r.warn)) return null;
  return {
    checked_at: r.checked_at,
    missing: r.missing,
    warn: r.warn,
    first_issue: parseIssue(r.first_issue),
  };
}
