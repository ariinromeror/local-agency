/**
 * RLS isolation check: user A sees only slug prueba-a; user B only prueba-b.
 * Uses SUPABASE_ANON_KEY only (never service role). Does not print secrets.
 * Usage (PowerShell): node --env-file=.env.local ops/test-tenant-isolation.mjs
 */

const url = process.env.SUPABASE_URL?.trim() ?? "";
const anonKey = process.env.SUPABASE_ANON_KEY?.trim() ?? "";
const passwordA = process.env.TEST_USER_A_PASSWORD?.trim() ?? "";
const passwordB = process.env.TEST_USER_B_PASSWORD?.trim() ?? "";

const missing = [];
if (!url) missing.push("SUPABASE_URL");
if (!anonKey) missing.push("SUPABASE_ANON_KEY");
if (!passwordA) missing.push("TEST_USER_A_PASSWORD");
if (!passwordB) missing.push("TEST_USER_B_PASSWORD");

if (missing.length > 0) {
  console.error(
    `Missing required environment variable(s): ${missing.join(", ")}`,
  );
  process.exit(1);
}

let baseUrl;
try {
  baseUrl = url.endsWith("/") ? url : `${url}/`;
  // Validate URL
  new URL(baseUrl);
} catch {
  console.error("SUPABASE_URL is not a valid URL");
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
 * @param {string} accessToken
 * @param {string} email
 * @returns {Promise<string[]>}
 */
async function fetchTenantSlugs(accessToken, email) {
  const restUrl = new URL("/rest/v1/tenants?select=slug", baseUrl);
  let response;
  try {
    response = await fetch(restUrl, {
      method: "GET",
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${accessToken}`,
        Accept: "application/json",
      },
    });
  } catch {
    console.error(`FAIL: tenants network error for ${email}`);
    process.exit(1);
  }

  if (!response.ok) {
    console.error(`FAIL: tenants HTTP ${response.status} for ${email}`);
    process.exit(1);
  }

  let rows;
  try {
    rows = await response.json();
  } catch {
    console.error(`FAIL: tenants response is not JSON for ${email}`);
    process.exit(1);
  }

  if (!Array.isArray(rows)) {
    console.error(`FAIL: tenants response is not an array for ${email}`);
    process.exit(1);
  }

  return rows.map((row) =>
    row && typeof row.slug === "string" ? row.slug : "",
  );
}

/**
 * @param {string} email
 * @param {string[]} slugs
 * @param {string} expected
 */
function assertOnlySlug(email, slugs, expected) {
  if (slugs.length !== 1 || slugs[0] !== expected) {
    console.error(
      `FAIL: ${email} expected only slug '${expected}', got ${slugs.length} row(s)`,
    );
    process.exit(1);
  }
}

const emailA = "prueba-a@ejemplo.com";
const emailB = "prueba-b@ejemplo.com";

const tokenA = await signIn(emailA, passwordA);
const tokenB = await signIn(emailB, passwordB);

const slugsA = await fetchTenantSlugs(tokenA, emailA);
const slugsB = await fetchTenantSlugs(tokenB, emailB);

assertOnlySlug(emailA, slugsA, "prueba-a");
assertOnlySlug(emailB, slugsB, "prueba-b");

console.log(
  "OK: tenant isolation (A sees prueba-a only; B sees prueba-b only)",
);
process.exitCode = 0;
