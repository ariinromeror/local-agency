import {
  hasValidServiceToken,
  isCallerAuthorized,
  resolveAuthMode,
} from "./access-auth.js";
import {
  createTenantR2PhotoUpload,
  deleteProducts,
  importCatalog,
  listTenantCatalog,
  parseDeleteRequest,
  parseImport,
  parsePhotoRequest,
} from "./catalog-admin.js";
import { confirmAlta, parseAltaConfirm, runAltaCheck } from "./alta.js";
import { assertEnv, isUuid, type AgencyApiEnv } from "./env.js";
import { corsHeaders, isOriginAllowed } from "./cors.js";
import { listCountries, listPlans } from "./catalogs.js";
import {
  listPayments,
  parseRegisterPayment,
  registerPayment,
} from "./payments.js";
import {
  advanceProvisioning,
  broadcastDryRun,
  getProvisioning,
  listProvisioningQueue,
  parseAdvance,
} from "./provisioning.js";
import {
  getOwnerAccess,
  linkOwner,
  parseOwnerEmail,
  replaceOwner,
} from "./owner-access.js";
import { startTelegramLink } from "./telegram-link.js";
import { handleTelegramWebhook } from "./telegram-webhook.js";
import {
  createTenant,
  getTenant,
  listTenants,
  parseCreateTenant,
  parsePatchTenant,
  patchTenant,
} from "./tenants.js";
import { errorResponse } from "./http-errors.js";
import { getPublishView, publishSummary, startPublish } from "./publish.js";
import { listVerticalCatalog } from "./verticals.js";
import { badRequest } from "./http-errors.js";
import { setStoreDomain } from "./store-domain.js";
import {
  deleteTenant,
  getDeleteSummary,
  parseDeleteTenant,
} from "./tenant-delete.js";
import { getRestaurantCard } from "./restaurant-card.js";
import { createUsageReader } from "./usage.js";

const readUsage = createUsageReader();

function json(
  request: Request,
  env: AgencyApiEnv,
  status: number,
  body: unknown,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...corsHeaders(request, env.AGENCY_DASHBOARD_ORIGINS),
    },
  });
}

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw badRequest("invalid_json");
  }
}

export default {
  async fetch(request: Request, env: AgencyApiEnv): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: corsHeaders(request, env.AGENCY_DASHBOARD_ORIGINS),
      });
    }

    const urlEarly = new URL(request.url);
    const pathEarly = urlEarly.pathname.replace(/\/$/, "") || "/";

    // Telegram sends neither Access headers nor Origin: this route (like GET /health) is open to
    // the gates below and is protected by its own secret header instead.
    if (request.method === "POST" && pathEarly === "/telegram/webhook") {
      return handleTelegramWebhook(request, env);
    }

    if (
      !isCallerAuthorized(request, env, {
        path: pathEarly,
        method: request.method,
      })
    ) {
      return json(request, env, 401, { error: "unauthorized" });
    }

    // Origin gate for browser CORS. Skip for GET /health (probe without Origin).
    // In service-token mode, skip when the Service Token is valid (proxy may omit Origin).
    const mode = resolveAuthMode(env);
    const isHealthProbe = request.method === "GET" && pathEarly === "/health";
    if (
      !isHealthProbe &&
      (mode === "origin-only" || !hasValidServiceToken(request, env))
    ) {
      if (!isOriginAllowed(request, env.AGENCY_DASHBOARD_ORIGINS)) {
        return json(request, env, 403, { error: "origin_not_allowed" });
      }
    }

    const path = pathEarly;
    const parts = path.split("/").filter(Boolean);

    try {
      if (request.method === "GET" && path === "/health") {
        return json(request, env, 200, {
          ok: true,
          service: "agency-api",
          ts: new Date().toISOString(),
        });
      }

      assertEnv(env);

      if (request.method === "GET" && path === "/countries") {
        return json(request, env, 200, { countries: await listCountries(env) });
      }

      if (request.method === "GET" && path === "/plans") {
        return json(request, env, 200, { plans: await listPlans(env) });
      }

      if (request.method === "GET" && path === "/verticals") {
        return json(request, env, 200, listVerticalCatalog());
      }

      if (request.method === "GET" && path === "/provisioning/queue") {
        return json(request, env, 200, {
          queue: await listProvisioningQueue(env),
        });
      }

      if (request.method === "POST" && path === "/broadcast/dry-run") {
        return json(request, env, 200, {
          dry_run: true,
          ...(await broadcastDryRun(env)),
        });
      }

      if (request.method === "GET" && path === "/publish/summary") {
        return json(request, env, 200, {
          items: await publishSummary(env),
        });
      }

      if (request.method === "GET" && path === "/usage") {
        return json(request, env, 200, await readUsage(env));
      }

      if (request.method === "GET" && path === "/tenants") {
        return json(request, env, 200, { tenants: await listTenants(env) });
      }

      if (request.method === "POST" && path === "/tenants") {
        const input = parseCreateTenant(await readJson(request));
        const tenant = await createTenant(env, input);
        return json(request, env, 201, { tenant });
      }

      if (parts[0] === "tenants" && parts[1] && isUuid(parts[1])) {
        const tenantId = parts[1];

        if (request.method === "GET" && parts.length === 2) {
          const tenant = await getTenant(env, tenantId);
          if (!tenant)
            return json(request, env, 404, { error: "tenant_not_found" });
          return json(request, env, 200, { tenant });
        }

        if (request.method === "DELETE" && parts.length === 2) {
          const confirm = parseDeleteTenant(await readJson(request));
          return json(
            request,
            env,
            200,
            await deleteTenant(env, tenantId, confirm),
          );
        }

        if (
          request.method === "GET" &&
          parts[2] === "delete-summary" &&
          parts.length === 3
        ) {
          return json(request, env, 200, await getDeleteSummary(env, tenantId));
        }

        if (request.method === "PATCH" && parts.length === 2) {
          const input = parsePatchTenant(await readJson(request));
          const tenant = await patchTenant(env, tenantId, input);
          return json(request, env, 200, { tenant });
        }

        if (
          request.method === "GET" &&
          parts[2] === "payments" &&
          parts.length === 3
        ) {
          return json(request, env, 200, {
            payments: await listPayments(env, tenantId),
          });
        }

        if (
          request.method === "POST" &&
          parts[2] === "payments" &&
          parts.length === 3
        ) {
          const input = parseRegisterPayment(await readJson(request));
          const payment = await registerPayment(env, tenantId, input);
          const tenant = await getTenant(env, tenantId);
          return json(request, env, 201, { payment, tenant });
        }

        if (
          request.method === "GET" &&
          parts[2] === "restaurant" &&
          parts.length === 3
        ) {
          return json(
            request,
            env,
            200,
            await getRestaurantCard(env, tenantId),
          );
        }

        if (
          request.method === "GET" &&
          parts[2] === "owner" &&
          parts.length === 3
        ) {
          return json(request, env, 200, await getOwnerAccess(env, tenantId));
        }

        if (
          request.method === "POST" &&
          parts[2] === "owner" &&
          parts.length === 3
        ) {
          const email = parseOwnerEmail(await readJson(request));
          return json(request, env, 200, await linkOwner(env, tenantId, email));
        }

        if (
          request.method === "PATCH" &&
          parts[2] === "owner" &&
          parts.length === 3
        ) {
          const email = parseOwnerEmail(await readJson(request));
          return json(
            request,
            env,
            200,
            await replaceOwner(env, tenantId, email),
          );
        }

        if (
          request.method === "GET" &&
          parts[2] === "catalog" &&
          parts.length === 3
        ) {
          return json(
            request,
            env,
            200,
            await listTenantCatalog(env, tenantId),
          );
        }

        if (
          request.method === "POST" &&
          parts[2] === "catalog" &&
          parts[3] === "import" &&
          parts.length === 4
        ) {
          const input = parseImport(await readJson(request));
          return json(
            request,
            env,
            200,
            await importCatalog(env, tenantId, input),
          );
        }

        if (
          request.method === "POST" &&
          parts[2] === "catalog" &&
          parts[3] === "delete" &&
          parts.length === 4
        ) {
          const skus = parseDeleteRequest(await readJson(request));
          return json(
            request,
            env,
            200,
            await deleteProducts(env, tenantId, skus),
          );
        }

        if (
          request.method === "POST" &&
          parts[2] === "catalog" &&
          parts[3] === "photo-upload" &&
          parts.length === 4
        ) {
          const photo = parsePhotoRequest(await readJson(request));
          return json(
            request,
            env,
            200,
            await createTenantR2PhotoUpload(env, tenantId, photo, new Date()),
          );
        }

        if (
          request.method === "GET" &&
          parts[2] === "provisioning" &&
          parts.length === 3
        ) {
          const data = await getProvisioning(env, tenantId);
          if (!data)
            return json(request, env, 404, { error: "tenant_not_found" });
          return json(request, env, 200, data);
        }

        if (
          request.method === "POST" &&
          parts[2] === "provisioning" &&
          parts[3] === "advance" &&
          parts.length === 4
        ) {
          const input = parseAdvance(await readJson(request));
          const data = await advanceProvisioning(env, tenantId, input);
          return json(request, env, 200, data);
        }

        if (
          request.method === "POST" &&
          parts[2] === "provisioning" &&
          parts[3] === "telegram-start" &&
          parts.length === 4
        ) {
          const data = await startTelegramLink(env, tenantId);
          return json(request, env, 200, data);
        }

        if (
          request.method === "POST" &&
          parts[2] === "alta" &&
          parts[3] === "check" &&
          parts.length === 4
        ) {
          return json(request, env, 200, await runAltaCheck(env, tenantId));
        }

        if (
          request.method === "POST" &&
          parts[2] === "alta" &&
          parts[3] === "confirm" &&
          parts.length === 4
        ) {
          const input = parseAltaConfirm(await readJson(request));
          return json(
            request,
            env,
            200,
            await confirmAlta(env, tenantId, input),
          );
        }

        if (
          request.method === "GET" &&
          parts[2] === "publish" &&
          parts.length === 3
        ) {
          return json(request, env, 200, await getPublishView(env, tenantId));
        }

        if (
          request.method === "POST" &&
          parts[2] === "publish" &&
          parts.length === 3
        ) {
          return json(request, env, 202, await startPublish(env, tenantId));
        }

        if (
          request.method === "POST" &&
          parts[2] === "domain" &&
          parts.length === 3
        ) {
          return json(
            request,
            env,
            200,
            await setStoreDomain(env, tenantId, await readJson(request)),
          );
        }
      }

      return json(request, env, 404, { error: "not_found" });
    } catch (err) {
      const { status, body } = errorResponse(err);
      return json(request, env, status, body);
    }
  },
};
