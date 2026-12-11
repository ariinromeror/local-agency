/**
 * Cloudflare Worker webhook for WhatsApp Cloud (Fase 5A / Nicho B).
 * Code scaffold only — no Meta E2E until credentials exist.
 * Do not enable in production without X-Hub-Signature-256 verification.
 */

import { CORE_PACKAGE_NAME } from "@local-saas-engine/core";
import { timingSafeEqualString } from "@local-saas-engine/core/timing-safe";

export const WA_GATEWAY_PACKAGE_NAME = "@local-saas-engine/wa-gateway" as const;

export type WaGatewayEnv = {
  WHATSAPP_VERIFY_TOKEN?: string;
  META_APP_SECRET?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
};

export function coreDependencyName(): typeof CORE_PACKAGE_NAME {
  return CORE_PACKAGE_NAME;
}

/** Meta webhook verification (GET). */
export function handleVerifyGet(url: URL, env: WaGatewayEnv): Response {
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  const expected = env.WHATSAPP_VERIFY_TOKEN?.trim() ?? "";
  if (
    mode === "subscribe" &&
    expected &&
    challenge &&
    timingSafeEqualString(token ?? "", expected)
  ) {
    return new Response(challenge, { status: 200 });
  }
  return new Response("forbidden", { status: 403 });
}

/**
 * POST stub: reject until signature verification is wired (5A.2).
 * Keeps fail-closed posture without Meta secrets.
 */
export function handleWebhookPost(
  _request: Request,
  _env: WaGatewayEnv,
): Response {
  return new Response(
    JSON.stringify({ error: "not_implemented_awaiting_meta" }),
    {
      status: 501,
      headers: { "content-type": "application/json; charset=utf-8" },
    },
  );
}

export default {
  async fetch(request: Request, env: WaGatewayEnv): Promise<Response> {
    const url = new URL(request.url);
    if (
      request.method === "GET" &&
      url.pathname.replace(/\/$/, "") === "/wa/webhook"
    ) {
      return handleVerifyGet(url, env);
    }
    if (
      request.method === "POST" &&
      url.pathname.replace(/\/$/, "") === "/wa/webhook"
    ) {
      return handleWebhookPost(request, env);
    }
    if (request.method === "GET" && url.pathname === "/health") {
      return new Response(
        JSON.stringify({
          ok: true,
          service: "wa-gateway",
          core: coreDependencyName(),
          meta: "stub",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }
    return new Response("not found", { status: 404 });
  },
};
