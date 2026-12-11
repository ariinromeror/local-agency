/**
 * owner-api isolation check: user A sees only its business (prueba-a) and user B only theirs
 * (prueba-b) through GET /me, and A cannot confirm an order of B by sending B's tenant_id.
 * Uses SUPABASE_ANON_KEY only (never service role). Does not print tokens or passwords.
 * Every call to owner-api carries the panel's Origin (the Worker refuses any other).
 * Usage: node --env-file=.env.local ops/test-owner-api-isolation.mjs
 * It needs OWNER_API_URL, SUPABASE_URL, SUPABASE_ANON_KEY, TEST_USER_A_PASSWORD, TEST_USER_B_PASSWORD
 * and, to check the cross-business order, TEST_TENANT_B_ID (the id of prueba-b).
 */

const PANEL_ORIGIN = "https://panel.mimbri.com";

const url = process.env.SUPABASE_URL?.trim() ?? "";
const anonKey = process.env.SUPABASE_ANON_KEY?.trim() ?? "";
const ownerApiUrl = process.env.OWNER_API_URL?.trim() ?? "";
const tenantBId = process.env.TEST_TENANT_B_ID?.trim() ?? "";
const passwordA = process.env.TEST_USER_A_PASSWORD?.trim() ?? "";
const passwordB = process.env.TEST_USER_B_PASSWORD?.trim() ?? "";

const missing = [];
if (!url) missing.push("SUPABASE_URL");
if (!anonKey) missing.push("SUPABASE_ANON_KEY");
if (!ownerApiUrl) missing.push("OWNER_API_URL");
if (!tenantBId) missing.push("TEST_TENANT_B_ID");
if (!passwordA) missing.push("TEST_USER_A_PASSWORD");
if (!passwordB) missing.push("TEST_USER_B_PASSWORD");

if (missing.length > 0) {
  console.error(
    `Missing required environment variable(s): ${missing.join(", ")}`,
  );
  process.exit(1);
}

let baseUrl;
let apiBase;
try {
  baseUrl = url.endsWith("/") ? url : `${url}/`;
  apiBase = ownerApiUrl.endsWith("/") ? ownerApiUrl : `${ownerApiUrl}/`;
  new URL(baseUrl);
  new URL(apiBase);
} catch {
  console.error("SUPABASE_URL or OWNER_API_URL is not a valid URL");
  process.exit(1);
}

/**
 * @param {string} email
 * @param {string} password
 * @returns {Promise<string>}
 */
async function signIn(email, password) {
  const tokenUrl = new URL("/auth/v1/token?grant_type=password", baseUrl);
  let response;
  try {
    response = await fetch(tokenUrl, {
      method: "POST",
      headers: {
        apikey: anonKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ email, password }),
    });
  } catch {
    console.error(`FAIL: sign-in network error for ${email}`);
    process.exit(1);
  }

  if (!response.ok) {
    console.error(`FAIL: sign-in HTTP ${response.status} for ${email}`);
    process.exit(1);
  }

  let body;
  try {
    body = await response.json();
  } catch {
    console.error(`FAIL: sign-in response is not JSON for ${email}`);
    process.exit(1);
  }

  const accessToken =
    typeof body?.access_token === "string" ? body.access_token : "";
  if (!accessToken) {
    console.error(`FAIL: sign-in missing access_token for ${email}`);
    process.exit(1);
  }
  return accessToken;
}

/**
 * One call to owner-api as a signed-in user, always with the panel's Origin.
 * @param {string} method
 * @param {string} pathAndQuery
 * @param {string} accessToken
 * @param {string} email
 * @returns {Promise<{ status: number, body: any }>}
 */
async function callOwnerApi(method, pathAndQuery, accessToken, email) {
  const target = new URL(pathAndQuery, apiBase);
  let response;
  try {
    response = await fetch(target, {
      method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Origin: PANEL_ORIGIN,
        Accept: "application/json",
        ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
      },
      ...(method === "POST" ? { body: "{}" } : {}),
    });
  } catch {
    console.error(`FAIL: owner-api network error for ${email}`);
    process.exit(1);
  }
  const body = await response.json().catch(() => null);
  return { status: response.status, body };
}

/**
 * @param {string} email
 * @param {string} accessToken
 * @param {string} expected
 */
async function assertOnlyMyBusiness(email, accessToken, expected) {
  const { status, body } = await callOwnerApi("GET", "/me", accessToken, email);
  if (status !== 200) {
    console.error(`FAIL: GET /me HTTP ${status} for ${email}`);
    process.exit(1);
  }
  const slug = typeof body?.tenant?.slug === "string" ? body.tenant.slug : "";
  if (slug !== expected) {
    console.error(`FAIL: ${email} expected business '${expected}' in /me`);
    process.exit(1);
  }
}

const emailA = "prueba-a@ejemplo.com";
const emailB = "prueba-b@ejemplo.com";

const tokenA = await signIn(emailA, passwordA);
const tokenB = await signIn(emailB, passwordB);

await assertOnlyMyBusiness(emailA, tokenA, "prueba-a");
await assertOnlyMyBusiness(emailB, tokenB, "prueba-b");

// A names B's business in the URL: the Worker must ignore it and look only in A's own.
const cross = await callOwnerApi(
  "POST",
  `/orders/PED-ZZZZZZZZ/confirm?tenant_id=${encodeURIComponent(tenantBId)}`,
  tokenA,
  emailA,
);
if (cross.status !== 404 || cross.body?.error !== "order_not_found") {
  console.error(
    `FAIL: ${emailA} confirming with another tenant_id expected 404 order_not_found, got ${cross.status}`,
  );
  process.exit(1);
}

// /sales: naming B's business in the URL must change nothing in A's answer.
const salesPath = "/sales?from=2026-01-01&to=2026-12-31";
const salesOwn = await callOwnerApi("GET", salesPath, tokenA, emailA);
const salesCross = await callOwnerApi(
  "GET",
  `${salesPath}&tenant_id=${encodeURIComponent(tenantBId)}`,
  tokenA,
  emailA,
);
if (
  salesOwn.status !== 200 ||
  salesCross.status !== 200 ||
  JSON.stringify(salesOwn.body) !== JSON.stringify(salesCross.body)
) {
  console.error(
    `FAIL: ${emailA} /sales with another tenant_id differs (HTTP ${salesOwn.status} vs ${salesCross.status})`,
  );
  process.exit(1);
}

// /publish/status: same rule.
const statusOwn = await callOwnerApi("GET", "/publish/status", tokenA, emailA);
const statusCross = await callOwnerApi(
  "GET",
  `/publish/status?tenant_id=${encodeURIComponent(tenantBId)}`,
  tokenA,
  emailA,
);
if (
  statusOwn.status !== 200 ||
  statusCross.status !== 200 ||
  JSON.stringify(statusOwn.body) !== JSON.stringify(statusCross.body)
) {
  console.error(
    `FAIL: ${emailA} /publish/status with another tenant_id differs (HTTP ${statusOwn.status} vs ${statusCross.status})`,
  );
  process.exit(1);
}

console.log(
  "OK: owner-api isolation (A sees prueba-a only; B sees prueba-b only; tenant_id in the URL is ignored)",
);
process.exitCode = 0;
