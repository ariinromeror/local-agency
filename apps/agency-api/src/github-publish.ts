import { isPlatformProject } from "@local-saas-engine/core/platform-projects";
import type { AgencyApiEnv } from "./env.js";
import type { RunStatus } from "./publish-state.js";

const PUBLISH_WORKFLOW_FILE = "publish-store.yml";
const UNPUBLISH_WORKFLOW_FILE = "unpublish-store.yml";

const PROJECT_RE = /^[a-z0-9][a-z0-9-]{0,56}[a-z0-9]$/;
const REPO_RE = /^[\w.-]+\/[\w.-]+$/;

/**
 * Only `https://<project>.pages.dev` and `https://<project>.mimbri.com` are publishable (the
 * project is the first label); anything else → null. `url` is the address without the trailing
 * slash, as `publish-store.yml` wants it in `site_url`.
 */
export function parseStoreUrl(
  siteUrl: string | null,
): { project: string; url: string } | null {
  if (!siteUrl) return null;
  const m = siteUrl.match(/^https:\/\/([^/.]+)\.(pages\.dev|mimbri\.com)\/?$/);
  const project = m?.[1];
  const domain = m?.[2];
  if (!project || !domain || !PROJECT_RE.test(project)) return null;
  if (isPlatformProject(project)) return null;
  return { project, url: `https://${project}.${domain}` };
}

export function projectNameFromSiteUrl(siteUrl: string | null): string | null {
  return parseStoreUrl(siteUrl)?.project ?? null;
}

function githubConfig(env: AgencyApiEnv): { token: string; repo: string } {
  const token = env.GITHUB_PUBLISH_TOKEN?.trim() ?? "";
  const repo = env.GITHUB_REPO?.trim() ?? "";
  if (!token || !REPO_RE.test(repo)) throw new Error("publish_not_configured");
  return { token, repo };
}

function githubHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "agency-api",
  };
}

export async function dispatchPublishWorkflow(
  env: AgencyApiEnv,
  input: {
    publishId: string;
    project: string;
    themeId: string;
    tenantId: string;
    /** The store's saved address (`parseStoreUrl(...).url`): the workflow builds with it. */
    siteUrl: string;
    /** La elección de la tienda; solo se manda lo que tiene valor. */
    look?: { paletteId?: string; fontPairId?: string; accentId?: string };
  },
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const { token, repo } = githubConfig(env);
  const res = await fetchImpl(
    `https://api.github.com/repos/${repo}/actions/workflows/${PUBLISH_WORKFLOW_FILE}/dispatches`,
    {
      method: "POST",
      headers: githubHeaders(token),
      body: JSON.stringify({
        ref: env.GITHUB_PUBLISH_REF?.trim() || "main",
        inputs: {
          publish_id: input.publishId,
          project: input.project,
          // The workflow reads the catalog from the database with this tenant_id.
          tenant_id: input.tenantId,
          theme_id: input.themeId,
          site_url: input.siteUrl,
          ...(input.look?.paletteId
            ? { palette_id: input.look.paletteId }
            : {}),
          ...(input.look?.fontPairId
            ? { font_pair_id: input.look.fontPairId }
            : {}),
          ...(input.look?.accentId ? { accent_id: input.look.accentId } : {}),
        },
      }),
    },
  );
  if (res.status !== 204) {
    throw new Error(`github_dispatch_failed_${res.status}`);
  }
}

/**
 * Asks GitHub to remove the store's `<project>.mimbri.com` address (domain in Pages + CNAME).
 * Only the project and the address go in; the DNS key lives in the workflow, never here.
 */
export async function dispatchUnpublishWorkflow(
  env: AgencyApiEnv,
  input: { project: string; siteUrl: string },
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  const { token, repo } = githubConfig(env);
  const res = await fetchImpl(
    `https://api.github.com/repos/${repo}/actions/workflows/${UNPUBLISH_WORKFLOW_FILE}/dispatches`,
    {
      method: "POST",
      headers: githubHeaders(token),
      body: JSON.stringify({
        ref: env.GITHUB_PUBLISH_REF?.trim() || "main",
        inputs: { project: input.project, site_url: input.siteUrl },
      }),
    },
  );
  if (res.status !== 204) {
    throw new Error(`github_dispatch_failed_${res.status}`);
  }
}

type GithubRun = {
  display_title?: string;
  status?: string;
  conclusion?: string | null;
  html_url?: string;
};

function mapRunStatus(run: GithubRun): RunStatus {
  if (run.status === "completed") {
    return run.conclusion === "success" ? "success" : "failure";
  }
  if (run.status === "in_progress") return "in_progress";
  return "queued";
}

export async function findPublishRun(
  env: AgencyApiEnv,
  publishId: string,
  sinceIso: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ status: RunStatus; run_url: string } | null> {
  const { token, repo } = githubConfig(env);
  const created = encodeURIComponent(`>=${sinceIso}`);
  const res = await fetchImpl(
    `https://api.github.com/repos/${repo}/actions/workflows/${PUBLISH_WORKFLOW_FILE}/runs?event=workflow_dispatch&per_page=30&created=${created}`,
    { method: "GET", headers: githubHeaders(token) },
  );
  if (!res.ok) throw new Error(`github_runs_failed_${res.status}`);
  const json = (await res.json()) as { workflow_runs?: GithubRun[] };
  const run = (json.workflow_runs ?? []).find((r) =>
    r.display_title?.includes(publishId),
  );
  if (!run) return null;
  return { status: mapRunStatus(run), run_url: run.html_url ?? "" };
}
