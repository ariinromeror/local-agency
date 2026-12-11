/**
 * Verifies that SUPABASE_URL responds to GET /auth/v1/health with the anon key.
 * Does not write data. Does not use SUPABASE_SERVICE_ROLE_KEY.
 * Usage (PowerShell): node --env-file=.env.local ops/check-supabase-connection.mjs
 */

const url = process.env.SUPABASE_URL?.trim() ?? "";
const anonKey = process.env.SUPABASE_ANON_KEY?.trim() ?? "";

const missing = [];
if (!url) missing.push("SUPABASE_URL");
if (!anonKey) missing.push("SUPABASE_ANON_KEY");

if (missing.length > 0) {
  console.error(
    `Missing required environment variable(s): ${missing.join(", ")}`,
  );
  process.exit(1);
}

let healthUrl;
try {
  healthUrl = new URL("/auth/v1/health", url.endsWith("/") ? url : `${url}/`);
} catch {
  console.error("SUPABASE_URL is not a valid URL");
  process.exit(1);
}

let response;
try {
  response = await fetch(healthUrl, {
    method: "GET",
    headers: {
      apikey: anonKey,
    },
  });
} catch (err) {
  const message = err instanceof Error ? err.message : "network error";
  console.error(`Connection failed: ${message}`);
  process.exit(1);
}

await response.text();

if (response.status >= 200 && response.status < 300) {
  console.log(`OK: auth health returned ${response.status}`);
  process.exitCode = 0;
} else {
  console.error(`Unexpected status: ${response.status}`);
  process.exit(1);
}
