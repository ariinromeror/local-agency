import type { OwnerApiEnv } from "./env.js";
import { ApiError } from "./http.js";
import { callRpc, supabaseFetch } from "./supabase.js";

/** The signed-in owner and their one business. */
export type OwnerContext = {
  userId: string;
  email: string;
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  currency: string;
  /** IANA zone of the business (countries.timezone), e.g. "America/Guayaquil". null only if it has no country. */
  timezone: string | null;
  /** Rubro del negocio (id de packages/templates, p. ej. "restaurante"); null si no lo tiene. */
  verticalId?: string | null;
  /** True when the business has no messaging entitlement: the panel only looks, never changes. */
  readOnly: boolean;
};

/**
 * The business timezone, for routes that count days. A business without one is a data problem on
 * our side, so the owner gets 503 (the cause goes to the log, never to the response).
 */
export function requireTimezone(ctx: OwnerContext): string {
  if (ctx.timezone === null) {
    console.error("[owner-api]", "owner_timezone_missing");
    throw new ApiError("service_unavailable", 503);
  }
  return ctx.timezone;
}

type Deps = {
  fetchImpl?: typeof fetch;
  now?: () => number;
  /** How long a resolved session is reused. Default 60 000 ms. */
  ttlMs?: number;
};

const DEFAULT_TTL_MS = 60_000;
const MAX_CACHED = 500;
const JWKS_TTL_MS = 10 * 60_000;
const JWKS_RELOAD_MIN_MS = 60_000;
/** «Última vez que entró»: como mucho una escritura por usuario y hora. */
const TOUCH_EVERY_MS = 60 * 60_000;

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function bearerToken(request: Request): string {
  const header = request.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(\S+)$/i.exec(header.trim());
  if (!m) throw new ApiError("unauthorized", 401);
  return m[1]!;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null;
}

/** Who owns this token, according to Supabase Auth. 401 if it is not a valid session. */
async function fetchUser(
  fetchImpl: typeof fetch,
  env: OwnerApiEnv,
  token: string,
): Promise<{ id: string; email: string }> {
  const res = await supabaseFetch(fetchImpl, env, "/auth/v1/user", {
    userToken: token,
  });
  if (res.status >= 500 || res.status === 429) {
    console.error("[owner-api]", `auth_user_status_${res.status}`);
    throw new ApiError("service_unavailable", 503);
  }
  if (!res.ok) {
    // Only the number: a 401 for every request would mean a wrong service key, not a bad token.
    console.error("[owner-api]", `auth_user_status_${res.status}`);
    throw new ApiError("unauthorized", 401);
  }
  const user = asRecord(await res.json().catch(() => null));
  const id = str(user?.["id"]);
  if (!id) throw new ApiError("unauthorized", 401);
  return { id, email: str(user?.["email"]) ?? "" };
}

type Jwk = JsonWebKey & { kid?: string };

function b64uBytes(text: string): Uint8Array | null {
  try {
    const b = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(b, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

function b64uJson(text: string): Record<string, unknown> | null {
  const bytes = b64uBytes(text);
  if (!bytes) return null;
  try {
    return asRecord(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    return null;
  }
}

/**
 * Comprueba la firma del token en este Worker con las claves públicas de Supabase (JWKS), sin
 * viajar a /auth/v1/user. `undefined` = no se puede comprobar aquí (no es un JWT ES256 de una clave
 * conocida): se pregunta a Auth como siempre. `null` = el token no vale (firma mala o caducado).
 */
async function verifyLocally(
  token: string,
  nowMs: number,
  getKeys: (reloadFor?: string) => Promise<Jwk[]>,
): Promise<{ id: string; email: string } | null | undefined> {
  const parts = token.split(".");
  if (parts.length !== 3) return undefined;
  const head = b64uJson(parts[0]!);
  const claims = b64uJson(parts[1]!);
  const sig = b64uBytes(parts[2]!);
  const kid = str(head?.["kid"]);
  if (!head || !claims || !sig || head["alg"] !== "ES256" || !kid) {
    return undefined;
  }
  const keys = await getKeys(kid);
  const jwk = keys.find((k) => k.kid === kid);
  if (!jwk) return undefined;
  let ok: boolean;
  try {
    const key = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    ok = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      sig,
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
    );
  } catch {
    return undefined;
  }
  if (!ok) return null;
  const exp = claims["exp"];
  if (typeof exp !== "number" || exp * 1000 <= nowMs) return null;
  if (claims["aud"] !== "authenticated") return null;
  const id = str(claims["sub"]);
  if (!id) return null;
  return { id, email: str(claims["email"]) ?? "" };
}

function toContext(
  user: { id: string; email: string },
  rows: unknown,
): OwnerContext {
  if (!Array.isArray(rows)) throw new Error("owner_memberships: not a list");
  if (rows.length === 0) throw new ApiError("account_not_linked", 403);
  if (rows.length > 1) throw new ApiError("account_multiple_tenants", 403);
  const row = asRecord(rows[0]);
  const tenantId = str(row?.["tenant_id"]);
  const name = str(row?.["name"]);
  const slug = str(row?.["slug"]);
  if (!row || !tenantId || !name || !slug) {
    throw new Error("owner_memberships: malformed row");
  }
  return {
    userId: user.id,
    email: user.email,
    tenantId,
    tenantName: name,
    tenantSlug: slug,
    currency: str(row["currency"]) ?? "",
    timezone: str(row["timezone"]),
    verticalId: str(row["template_id"]),
    readOnly: asRecord(row["entitlements"])?.["messaging_enabled"] !== true,
  };
}

/**
 * Turns `Authorization: Bearer <token>` into the owner's context. The answer is kept per token
 * (SHA-256, in the isolate's memory) for `ttlMs`; failures are never kept.
 */
export function createAuth(deps: Deps = {}): {
  resolve(request: Request, env: OwnerApiEnv): Promise<OwnerContext>;
} {
  const doFetch = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;
  const ttlMs = deps.ttlMs ?? DEFAULT_TTL_MS;
  const cache = new Map<string, { ctx: OwnerContext; expires: number }>();
  const touched = new Map<string, number>();
  let jwks: { keys: Jwk[]; at: number } | null = null;
  let lastReload = -Infinity;

  /** Claves públicas en memoria 10 min; un `kid` que no está recarga la lista (como mucho 1 vez por minuto). */
  async function getKeys(env: OwnerApiEnv, kid?: string): Promise<Jwk[]> {
    const t = now();
    const fresh = jwks !== null && t - jwks.at < JWKS_TTL_MS;
    const missing =
      fresh && kid !== undefined && !jwks!.keys.some((k) => k.kid === kid);
    if (fresh && !missing) return jwks!.keys;
    // Sin freno, un JWKS caído se pediría (con 5 s de espera) en cada petición.
    if (t - lastReload < JWKS_RELOAD_MIN_MS) return jwks?.keys ?? [];
    lastReload = t;
    try {
      const base = (env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
      if (!/^https?:\/\//.test(base)) return jwks?.keys ?? [];
      const res = await doFetch(`${base}/auth/v1/.well-known/jwks.json`, {
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) return jwks?.keys ?? [];
      const body = asRecord(await res.json().catch(() => null));
      const keys = Array.isArray(body?.["keys"]) ? (body["keys"] as Jwk[]) : [];
      jwks = { keys, at: t };
      return keys;
    } catch {
      return jwks?.keys ?? [];
    }
  }

  /** Apunta que el dueño entró. Nunca hace fallar la petición; si falla, se reintenta en la siguiente. */
  async function touchLastSeen(env: OwnerApiEnv, ctx: OwnerContext) {
    const t = now();
    const last = touched.get(ctx.userId);
    if (last !== undefined && t - last < TOUCH_EVERY_MS) return;
    try {
      await callRpc(doFetch, env, "touch_owner_last_seen", {
        p_user: ctx.userId,
        p_tenant: ctx.tenantId,
      });
      if (touched.size >= MAX_CACHED) touched.clear();
      touched.set(ctx.userId, t);
    } catch {
      // La hora de entrada es un dato de ayuda: sin ella el panel funciona igual.
    }
  }

  function remember(key: string, ctx: OwnerContext): void {
    const t = now();
    if (cache.size >= MAX_CACHED) {
      for (const [k, v] of cache) if (v.expires <= t) cache.delete(k);
      if (cache.size >= MAX_CACHED) cache.clear();
    }
    cache.set(key, { ctx, expires: t + ttlMs });
  }

  return {
    async resolve(request, env) {
      const token = bearerToken(request);
      const key = await sha256Hex(token);
      const hit = cache.get(key);
      if (hit && now() < hit.expires) return hit.ctx;

      const local = await verifyLocally(token, now(), (kid) =>
        getKeys(env, kid),
      );
      if (local === null) throw new ApiError("unauthorized", 401);
      const user = local ?? (await fetchUser(doFetch, env, token));
      const rows = await callRpc(doFetch, env, "owner_memberships", {
        p_user: user.id,
      });
      const ctx = toContext(user, rows);
      remember(key, ctx);
      await touchLastSeen(env, ctx);
      return ctx;
    },
  };
}
