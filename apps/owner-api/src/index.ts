import { createAuth, requireTimezone, type OwnerContext } from "./auth.js";
import type { OwnerApiEnv } from "./env.js";
import {
  createProduct,
  deleteProduct,
  listCatalog,
  updateProduct,
} from "./catalog.js";
import { isSkuShape, parseProductInput } from "./catalog-schema.js";
import { isDay } from "@local-saas-engine/core/local-day";
import { ApiError, errorResponse, json, readBody } from "./http.js";
import { confirmOrder, listOrders, parseOrderFilters } from "./orders.js";
import { getSales, parseSalesRange } from "./sales.js";
import { createR2PhotoUpload } from "./photos.js";
import { parseR2UploadRequest } from "@local-saas-engine/core/r2-upload";
import {
  deleteSubscription,
  getPushConfig,
  parseSubscribeBody,
  parseUnsubscribeBody,
  saveSubscription,
} from "./push.js";
import { publishQuietly, publishStore } from "./publish.js";
import { getPublishStatus } from "./publish-status.js";
import { fetchStoreUrl } from "./site.js";
import { getSettings, parseSettingsInput, saveSettings } from "./settings.js";
import {
  createDish,
  createExpense,
  createIngredient,
  deleteDish,
  deleteExpense,
  deleteIngredient,
  expenseSummary,
  getKitchenSettings,
  listDishes,
  listExpenses,
  listIngredients,
  findGuestName,
  listReservationDays,
  listReservations,
  listVerdicts,
  saveKitchenSettings,
  saveReservation,
  setReservationStatus,
  updateDish,
  updateExpense,
  updateIngredient,
  listStock,
  countStock,
  recordPurchase,
  recordPurchasesBatch,
  salesCountsOfDay,
  sellDish,
  setIngredientMin,
  undoSale,
} from "./kitchen.js";
import { monthSummary, todayView } from "./kitchen-summary.js";
import {
  isUuid,
  parseDishInput,
  parseExpenseInput,
  parseCountInput,
  parseIngredientInput,
  parsePurchasesInput,
  parseDayParam,
  parseMinInput,
  parseMonth,
  parsePurchaseInput,
  parseReservationInput,
  parseReservationStatus,
  parseSaleInput,
  parseSettingsInput as parseKitchenSettingsInput,
} from "./kitchen-schema.js";

const RATE_WINDOW_MS = 60_000;
const DEFAULT_RATE_MAX = 120;
const MAX_RATE_BUCKETS = 5000;

type HandlerDeps = {
  auth: ReturnType<typeof createAuth>;
  fetchImpl?: typeof fetch;
  now?: () => number;
};

/** What a route receives once the Origin, the rate limit and the owner's session have passed. */
type RouteArgs = {
  request: Request;
  env: OwnerApiEnv;
  owner: OwnerContext;
  /** Body text (max 4 KB) for POST routes; empty string otherwise. */
  rawBody: string;
  /** Values of the `:name` segments of the matched path. */
  params: Record<string, string>;
  fetchImpl: typeof fetch;
  now: () => number;
};
type Route = (args: RouteArgs) => Promise<Response> | Response;

const ORDER_CODE = /^PED-[A-Z0-9]{8}$/;

/** `{ "force"?: boolean }`; an empty body means no force. Anything else is 400 `invalid_body`. */
function parseForce(rawBody: string): boolean {
  if (rawBody.trim() === "") return false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    throw new ApiError("invalid_body", 400);
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new ApiError("invalid_body", 400);
  }
  const force = (parsed as Record<string, unknown>)["force"];
  if (force === undefined) return false;
  if (typeof force !== "boolean") throw new ApiError("invalid_body", 400);
  return force;
}

/** The body of POST /catalog and PUT /catalog/:sku: JSON, validated. Not JSON → 400 `invalid_body`. */
function parseProductBody(rawBody: string) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    throw new ApiError("invalid_body", 400);
  }
  return parseProductInput(parsed);
}

/** `{ "size": positive integer }` (bytes of the photo). Anything else is 400 `invalid_body`. */
/** True when the body is a JSON object with a `sizes` key (the R2 contract). */
function isR2Body(rawBody: string): boolean {
  try {
    const parsed: unknown = JSON.parse(rawBody);
    return (
      parsed !== null &&
      typeof parsed === "object" &&
      "sizes" in (parsed as Record<string, unknown>)
    );
  } catch {
    return false;
  }
}

/** A SKU in the URL that cannot be a product's is simply "not found" (and nothing is queried). */
function skuParam(params: Record<string, string>): string {
  const sku = params["sku"] ?? "";
  if (!isSkuShape(sku)) throw new ApiError("product_not_found", 404);
  return sku;
}

/** The body as JSON; not JSON → 400 `invalid_body`. */
function parseJson(rawBody: string): unknown {
  try {
    return JSON.parse(rawBody);
  } catch {
    throw new ApiError("invalid_body", 400);
  }
}

/** An `:id` that is not a UUID cannot exist: "not found" without asking the database. */
function idParam(params: Record<string, string>, notFound: string): string {
  const id = params["id"] ?? "";
  if (!isUuid(id)) throw new ApiError(notFound, 404);
  return id.toLowerCase();
}

/** `?month=YYYY-MM`, or this month in the business's timezone. */
function monthParam(request: Request, owner: OwnerContext, now: () => number) {
  return parseMonth(
    new URL(request.url).searchParams.get("month"),
    requireTimezone(owner),
    now(),
  );
}

/** `?day=YYYY-MM-DD`, or today in the business's timezone. */
function dayParam(request: Request, owner: OwnerContext, now: () => number) {
  return parseDayParam(
    new URL(request.url).searchParams.get("day"),
    requireTimezone(owner),
    now(),
  );
}

/**
 * Routes that need the owner's session, by "METHOD /path"; `:name` segments are parameters.
 * The business always comes from the session (`owner`): a `tenant_id` in the URL or the body is ignored.
 */
const ROUTES: Record<string, Route> = {
  "GET /me": async ({ env, owner, fetchImpl }) =>
    json(
      {
        email: owner.email,
        tenant: {
          name: owner.tenantName,
          slug: owner.tenantSlug,
          currency: owner.currency,
          timezone: owner.timezone,
          vertical: owner.verticalId ?? null,
          storeUrl: await fetchStoreUrl(env, owner, fetchImpl),
        },
        readOnly: owner.readOnly,
      },
      200,
    ),
  "GET /orders": async ({ request, env, owner, fetchImpl }) => {
    const filters = parseOrderFilters(new URL(request.url).searchParams);
    return json(await listOrders(env, owner, filters, fetchImpl), 200);
  },
  "GET /sales": async ({ request, env, owner, fetchImpl }) => {
    const range = parseSalesRange(new URL(request.url).searchParams);
    return json(await getSales(env, owner, range, fetchImpl), 200);
  },
  "POST /orders/:code/confirm": async ({
    env,
    owner,
    rawBody,
    params,
    fetchImpl,
  }) => {
    const code = params["code"] ?? "";
    if (!ORDER_CODE.test(code)) throw new ApiError("invalid_order_code", 400);
    const force = parseForce(rawBody);
    return json(await confirmOrder(env, owner, code, force, fetchImpl), 200);
  },
  "GET /catalog": async ({ env, owner, fetchImpl }) =>
    json(await listCatalog(env, owner, fetchImpl), 200),
  "POST /catalog": async ({ env, owner, rawBody, fetchImpl }) => {
    if (owner.readOnly) throw new ApiError("tenant_read_only", 403);
    const input = parseProductBody(rawBody);
    return json(await createProduct(env, owner, input, fetchImpl), 200);
  },
  // El cuerpo se ignora: el negocio sale siempre de la sesión.
  "GET /settings": async ({ env, owner, fetchImpl }) =>
    json(await getSettings(env, owner, fetchImpl), 200),
  "PUT /settings": async ({ env, owner, rawBody, fetchImpl }) => {
    if (owner.readOnly) throw new ApiError("tenant_read_only", 403);
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      throw new ApiError("invalid_body", 400);
    }
    const input = parseSettingsInput(parsed);
    return json(await saveSettings(env, owner, input, fetchImpl), 200);
  },
  "GET /push/config": ({ env }) => json(getPushConfig(env), 200),
  // Activar avisos no cambia el negocio: también se permite en solo lectura.
  "POST /push/subscribe": async ({ env, owner, rawBody, fetchImpl }) =>
    json(
      await saveSubscription(
        env,
        owner,
        parseSubscribeBody(rawBody),
        fetchImpl,
      ),
      200,
    ),
  "DELETE /push/subscribe": async ({ env, owner, rawBody, fetchImpl }) =>
    json(
      await deleteSubscription(
        env,
        owner,
        parseUnsubscribeBody(rawBody),
        fetchImpl,
      ),
      200,
    ),
  "GET /publish/status": async ({ env, owner, fetchImpl, now }) =>
    json(await getPublishStatus(env, owner, fetchImpl, now), 200),
  "POST /publish": async ({ env, owner, fetchImpl, now }) =>
    json(await publishStore(env, owner, fetchImpl, now), 200),
  "POST /catalog/photo-url": async ({
    env,
    owner,
    rawBody,
    fetchImpl,
    now,
  }) => {
    if (owner.readOnly) throw new ApiError("tenant_read_only", 403);
    // Solo el contrato de R2: { sizes, format }. El viejo { size } (una foto a Supabase) ya no existe.
    if (!isR2Body(rawBody)) throw new ApiError("upload_contract_outdated", 410);
    const request = parseR2UploadRequest(JSON.parse(rawBody));
    if (request === null) throw new ApiError("invalid_body", 400);
    return json(
      await createR2PhotoUpload(
        env,
        owner,
        request,
        fetchImpl,
        new Date(now()),
      ),
      200,
    );
  },
  "PUT /catalog/:sku": async ({ env, owner, rawBody, params, fetchImpl }) => {
    if (owner.readOnly) throw new ApiError("tenant_read_only", 403);
    const sku = skuParam(params);
    const input = parseProductBody(rawBody);
    return json(await updateProduct(env, owner, sku, input, fetchImpl), 200);
  },
  "DELETE /catalog/:sku": async ({ env, owner, params, fetchImpl }) => {
    if (owner.readOnly) throw new ApiError("tenant_read_only", 403);
    return json(
      await deleteProduct(env, owner, skuParam(params), fetchImpl),
      200,
    );
  },
  // Mi Cocina (rubro Restaurante). Las escrituras rechazan el solo lectura antes de leer el cuerpo.
  "GET /kitchen/ingredients": async ({ env, owner, fetchImpl }) =>
    json(await listIngredients(env, owner, fetchImpl), 200),
  "POST /kitchen/ingredients": async ({ env, owner, rawBody, fetchImpl }) => {
    if (owner.readOnly) throw new ApiError("tenant_read_only", 403);
    const input = parseIngredientInput(parseJson(rawBody));
    return json(await createIngredient(env, owner, input, fetchImpl), 200);
  },
  "PUT /kitchen/ingredients/:id": async ({
    env,
    owner,
    rawBody,
    params,
    fetchImpl,
  }) => {
    if (owner.readOnly) throw new ApiError("tenant_read_only", 403);
    const id = idParam(params, "ingredient_not_found");
    const input = parseIngredientInput(parseJson(rawBody));
    return json(await updateIngredient(env, owner, id, input, fetchImpl), 200);
  },
  "DELETE /kitchen/ingredients/:id": async ({
    env,
    owner,
    params,
    fetchImpl,
  }) => {
    if (owner.readOnly) throw new ApiError("tenant_read_only", 403);
    const id = idParam(params, "ingredient_not_found");
    return json(await deleteIngredient(env, owner, id, fetchImpl), 200);
  },
  "GET /kitchen/dishes": async ({ env, owner, fetchImpl }) =>
    json(await listDishes(env, owner, fetchImpl), 200),
  "POST /kitchen/dishes": async ({ env, owner, rawBody, fetchImpl, now }) => {
    if (owner.readOnly) throw new ApiError("tenant_read_only", 403);
    const input = parseDishInput(parseJson(rawBody));
    const { webChanged, ...saved } = await createDish(
      env,
      owner,
      input,
      fetchImpl,
    );
    if (webChanged) await publishQuietly(env, owner, fetchImpl, now);
    return json(saved, 200);
  },
  "PUT /kitchen/dishes/:id": async ({
    env,
    owner,
    rawBody,
    params,
    fetchImpl,
    now,
  }) => {
    if (owner.readOnly) throw new ApiError("tenant_read_only", 403);
    const id = idParam(params, "dish_not_found");
    const input = parseDishInput(parseJson(rawBody));
    const { webChanged, ...saved } = await updateDish(
      env,
      owner,
      id,
      input,
      fetchImpl,
    );
    if (webChanged) await publishQuietly(env, owner, fetchImpl, now);
    return json(saved, 200);
  },
  "DELETE /kitchen/dishes/:id": async ({
    env,
    owner,
    params,
    fetchImpl,
    now,
  }) => {
    if (owner.readOnly) throw new ApiError("tenant_read_only", 403);
    const id = idParam(params, "dish_not_found");
    const deleted = await deleteDish(env, owner, id, fetchImpl);
    await publishQuietly(env, owner, fetchImpl, now);
    return json(deleted, 200);
  },
  "GET /kitchen/expenses": async ({ request, env, owner, fetchImpl, now }) =>
    json(
      await listExpenses(
        env,
        owner,
        monthParam(request, owner, now),
        fetchImpl,
      ),
      200,
    ),
  "GET /kitchen/expenses/summary": async ({
    request,
    env,
    owner,
    fetchImpl,
    now,
  }) =>
    json(
      await expenseSummary(
        env,
        owner,
        monthParam(request, owner, now),
        fetchImpl,
      ),
      200,
    ),
  "GET /kitchen/settings": async ({ env, owner, fetchImpl }) =>
    json(await getKitchenSettings(env, owner, fetchImpl), 200),
  "PUT /kitchen/settings": async ({ env, owner, rawBody, fetchImpl }) => {
    if (owner.readOnly) throw new ApiError("tenant_read_only", 403);
    const input = parseKitchenSettingsInput(parseJson(rawBody));
    return json(
      await saveKitchenSettings(
        env,
        owner,
        input.monthlyDishesEstimate,
        fetchImpl,
      ),
      200,
    );
  },
  "GET /kitchen/verdicts": async ({ env, owner, fetchImpl, now }) =>
    json(await listVerdicts(env, owner, now(), fetchImpl), 200),
  "GET /kitchen/reservations": async ({
    request,
    env,
    owner,
    fetchImpl,
    now,
  }) =>
    json(
      await listReservations(
        env,
        owner,
        dayParam(request, owner, now),
        fetchImpl,
      ),
      200,
    ),
  "GET /kitchen/reservations/days": async ({
    request,
    env,
    owner,
    fetchImpl,
    now,
  }) => {
    const q = new URL(request.url).searchParams;
    const from = q.get("from");
    const to = q.get("to");
    if (from === null || to === null || !isDay(from) || !isDay(to)) {
      throw new ApiError("invalid_day", 400);
    }
    return json(
      await listReservationDays(env, owner, from, to, now(), fetchImpl),
      200,
    );
  },
  "GET /kitchen/reservations/guest": async ({
    request,
    env,
    owner,
    fetchImpl,
  }) =>
    json(
      await findGuestName(
        env,
        owner,
        new URL(request.url).searchParams.get("phone") ?? "",
        fetchImpl,
      ),
      200,
    ),
  "POST /kitchen/reservations": async ({ env, owner, rawBody, fetchImpl }) => {
    if (owner.readOnly) throw new ApiError("tenant_read_only", 403);
    const input = parseReservationInput(parseJson(rawBody));
    return json(await saveReservation(env, owner, null, input, fetchImpl), 200);
  },
  "PUT /kitchen/reservations/:id": async ({
    env,
    owner,
    rawBody,
    params,
    fetchImpl,
  }) => {
    if (owner.readOnly) throw new ApiError("tenant_read_only", 403);
    const id = idParam(params, "reservation_not_found");
    const input = parseReservationInput(parseJson(rawBody));
    return json(await saveReservation(env, owner, id, input, fetchImpl), 200);
  },
  "PUT /kitchen/reservations/:id/status": async ({
    env,
    owner,
    rawBody,
    params,
    fetchImpl,
  }) => {
    if (owner.readOnly) throw new ApiError("tenant_read_only", 403);
    const id = idParam(params, "reservation_not_found");
    const status = parseReservationStatus(parseJson(rawBody));
    return json(
      await setReservationStatus(env, owner, id, status, fetchImpl),
      200,
    );
  },
  "GET /kitchen/today": async ({ env, owner, fetchImpl, now }) =>
    json(await todayView(env, owner, now(), fetchImpl), 200),
  "GET /kitchen/month": async ({ request, env, owner, fetchImpl, now }) =>
    json(
      await monthSummary(
        env,
        owner,
        monthParam(request, owner, now),
        fetchImpl,
      ),
      200,
    ),
  "GET /kitchen/stock": async ({ env, owner, fetchImpl }) =>
    json(await listStock(env, owner, fetchImpl), 200),
  "POST /kitchen/purchases": async ({
    env,
    owner,
    rawBody,
    fetchImpl,
    now,
  }) => {
    if (owner.readOnly) throw new ApiError("tenant_read_only", 403);
    const input = parsePurchaseInput(parseJson(rawBody));
    return json(await recordPurchase(env, owner, input, now(), fetchImpl), 200);
  },
  "POST /kitchen/purchases/batch": async ({
    env,
    owner,
    rawBody,
    fetchImpl,
    now,
  }) => {
    if (owner.readOnly) throw new ApiError("tenant_read_only", 403);
    const input = parsePurchasesInput(parseJson(rawBody));
    return json(
      await recordPurchasesBatch(env, owner, input, now(), fetchImpl),
      200,
    );
  },
  "POST /kitchen/stock/count": async ({
    env,
    owner,
    rawBody,
    fetchImpl,
    now,
  }) => {
    if (owner.readOnly) throw new ApiError("tenant_read_only", 403);
    const input = parseCountInput(parseJson(rawBody));
    return json(await countStock(env, owner, input, now(), fetchImpl), 200);
  },
  "PUT /kitchen/ingredients/:id/min": async ({
    env,
    owner,
    rawBody,
    params,
    fetchImpl,
  }) => {
    if (owner.readOnly) throw new ApiError("tenant_read_only", 403);
    const id = idParam(params, "ingredient_not_found");
    const { minQuantity } = parseMinInput(parseJson(rawBody));
    return json(
      await setIngredientMin(env, owner, id, minQuantity, fetchImpl),
      200,
    );
  },
  "GET /kitchen/sales": async ({ request, env, owner, fetchImpl, now }) =>
    json(
      await salesCountsOfDay(
        env,
        owner,
        dayParam(request, owner, now),
        fetchImpl,
      ),
      200,
    ),
  "POST /kitchen/sales": async ({ env, owner, rawBody, fetchImpl, now }) => {
    if (owner.readOnly) throw new ApiError("tenant_read_only", 403);
    const input = parseSaleInput(parseJson(rawBody));
    return json(await sellDish(env, owner, input, now(), fetchImpl), 200);
  },
  "DELETE /kitchen/sales/:id": async ({ env, owner, params, fetchImpl }) => {
    if (owner.readOnly) throw new ApiError("tenant_read_only", 403);
    const id = idParam(params, "sale_not_found");
    return json(await undoSale(env, owner, id, fetchImpl), 200);
  },
  "POST /kitchen/expenses": async ({ env, owner, rawBody, fetchImpl }) => {
    if (owner.readOnly) throw new ApiError("tenant_read_only", 403);
    const input = parseExpenseInput(parseJson(rawBody));
    return json(await createExpense(env, owner, input, fetchImpl), 200);
  },
  "PUT /kitchen/expenses/:id": async ({
    env,
    owner,
    rawBody,
    params,
    fetchImpl,
  }) => {
    if (owner.readOnly) throw new ApiError("tenant_read_only", 403);
    const id = idParam(params, "expense_not_found");
    const input = parseExpenseInput(parseJson(rawBody));
    return json(await updateExpense(env, owner, id, input, fetchImpl), 200);
  },
  "DELETE /kitchen/expenses/:id": async ({ env, owner, params, fetchImpl }) => {
    if (owner.readOnly) throw new ApiError("tenant_read_only", 403);
    const id = idParam(params, "expense_not_found");
    return json(await deleteExpense(env, owner, id, fetchImpl), 200);
  },
};

/**
 * Finds the route for a method and path. `pathKnown` is true when some method serves the path
 * (so a preflight for it is answered).
 */
function matchRoute(
  method: string,
  path: string,
): { route: Route | null; params: Record<string, string>; pathKnown: boolean } {
  const segments = path.split("/");
  let pathKnown = false;
  for (const [key, route] of Object.entries(ROUTES)) {
    const [routeMethod, pattern] = key.split(" ") as [string, string];
    const parts = pattern.split("/");
    if (parts.length !== segments.length) continue;
    const params: Record<string, string> = {};
    const fits = parts.every((part, i) => {
      if (part.startsWith(":")) {
        params[part.slice(1)] = segments[i]!;
        return segments[i] !== "";
      }
      return part === segments[i];
    });
    if (!fits) continue;
    pathKnown = true;
    if (routeMethod === method) return { route, params, pathKnown };
  }
  return { route: null, params: {}, pathKnown };
}

function allowedOrigins(env: OwnerApiEnv): string[] {
  return (env.OWNER_PANEL_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
}

/** CORS for an Origin already checked: only the panel can read the answer. */
function corsHeaders(origin: string): Record<string, string> {
  return {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
    "access-control-allow-headers": "authorization, content-type",
    "access-control-max-age": "86400",
    vary: "Origin",
  };
}

export function createHandler(deps: HandlerDeps) {
  const doFetch = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;
  // In memory: valid per isolate (enough for a few owners).
  const rateBuckets = new Map<string, { start: number; count: number }>();

  function allowRate(key: string, max: number): boolean {
    const t = now();
    if (rateBuckets.size >= MAX_RATE_BUCKETS) {
      for (const [k, b] of rateBuckets) {
        if (t - b.start > RATE_WINDOW_MS) rateBuckets.delete(k);
      }
    }
    let b = rateBuckets.get(key);
    if (!b || t - b.start > RATE_WINDOW_MS) {
      b = { start: t, count: 0 };
      rateBuckets.set(key, b);
    }
    b.count += 1;
    return b.count <= max;
  }

  return async function handle(
    request: Request,
    env: OwnerApiEnv,
  ): Promise<Response> {
    const path = new URL(request.url).pathname.replace(/\/$/, "") || "/";
    // Open and with no data: only says the Worker is alive.
    if (request.method === "GET" && path === "/health") {
      return json({ ok: true, service: "owner-api" }, 200);
    }

    // Once the Origin is accepted every answer (errors included) carries CORS.
    let cors: Record<string, string> = {};
    try {
      // CORS only stops browsers; here a request from anywhere else is cut too.
      const origin = request.headers.get("origin");
      if (!origin || !allowedOrigins(env).includes(origin)) {
        throw new ApiError("origin_not_allowed", 403);
      }
      cors = corsHeaders(origin);

      const max = Number(env.RATE_MAX) || DEFAULT_RATE_MAX;
      const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
      if (!allowRate(ip, max)) throw new ApiError("rate_limited", 429);

      const isPreflight = request.method === "OPTIONS";
      const { route, params, pathKnown } = matchRoute(request.method, path);
      if (!route && !(isPreflight && pathKnown)) {
        throw new ApiError("not_found", 404);
      }
      if (isPreflight)
        return new Response(null, { status: 204, headers: cors });

      const owner = await deps.auth.resolve(request, env);
      const rawBody =
        request.method === "POST" ||
        request.method === "PUT" ||
        request.method === "DELETE"
          ? await readBody(request)
          : "";
      const res = await route!({
        request,
        env,
        owner,
        rawBody,
        params,
        fetchImpl: doFetch,
        now,
      });
      for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
      return res;
    } catch (err) {
      const { status, body } = errorResponse(err);
      return json(body, status, cors);
    }
  };
}

const handle = createHandler({ auth: createAuth() });

export default {
  fetch(request: Request, env: OwnerApiEnv): Promise<Response> {
    return handle(request, env);
  },
};
