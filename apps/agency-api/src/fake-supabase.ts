import { vi } from "vitest";
import type { AgencyApiEnv } from "./env.js";
import type { PublishState } from "./publish-state.js";

export const fakeEnv = {
  SUPABASE_URL: "https://x.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "k".repeat(30),
  GITHUB_PUBLISH_TOKEN: "test-token",
  GITHUB_REPO: "acme/store",
} as AgencyApiEnv;

/** In-memory stand-in for the tenant_publish_state PostgREST table (test-only). */
export function stubPublishStateTable(
  initial: Record<string, PublishState> = {},
  /** Force the outcome of claim_publish_slot (simulates losing a race), skipping the emulation. */
  opts: { claimOverride?: boolean } = {},
) {
  const rows = new Map<string, PublishState>(Object.entries(initial));
  const writes: { tenantId: string; state: PublishState }[] = [];
  const claims: { tenantId: string; staleBefore: string }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url);
      if (u.includes("/rest/v1/rpc/claim_publish_slot")) {
        // Same rule as the SQL function: win unless another run is in flight and not stale.
        const b = JSON.parse(String(init?.body)) as {
          p_tenant_id: string;
          p_state: PublishState;
          p_stale_before: string;
        };
        claims.push({ tenantId: b.p_tenant_id, staleBefore: b.p_stale_before });
        const run = rows.get(b.p_tenant_id)?.run;
        const inFlight =
          !!run &&
          (run.status === "queued" || run.status === "in_progress") &&
          Date.parse(run.started_at) >= Date.parse(b.p_stale_before);
        const won = opts.claimOverride ?? !inFlight;
        if (won && opts.claimOverride === undefined) {
          rows.set(b.p_tenant_id, b.p_state);
          writes.push({ tenantId: b.p_tenant_id, state: b.p_state });
        }
        return new Response(JSON.stringify(won), { status: 200 });
      }
      if (!u.includes("/rest/v1/tenant_publish_state")) {
        return new Response("unexpected", { status: 500 });
      }
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as {
          tenant_id: string;
          state: PublishState;
        };
        rows.set(body.tenant_id, body.state);
        writes.push({ tenantId: body.tenant_id, state: body.state });
        return new Response(null, { status: 201 });
      }
      if (u.includes("select=tenant_id,run_status")) {
        return new Response(
          JSON.stringify(
            [...rows.entries()].map(([tenant_id, s]) => ({
              tenant_id,
              run_status: s.run?.status ?? null,
            })),
          ),
          { status: 200 },
        );
      }
      const m = u.match(/tenant_id=eq\.([^&]+)/);
      const id = m ? decodeURIComponent(m[1] ?? "") : "";
      const row = rows.get(id);
      return new Response(JSON.stringify(row ? [{ state: row }] : []), {
        status: 200,
      });
    }),
  );
  return { rows, writes, claims };
}
