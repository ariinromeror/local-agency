const SITEVERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/**
 * Verifies a Cloudflare Turnstile token. Fails closed: a missing token, a
 * network error, a non-JSON answer or anything other than `success === true`
 * all return false. The token must also have been issued for `expectedHostname`
 * (the store site that made the request), so one store's token is useless on another.
 */
export async function verifyTurnstile(
  token: string | null,
  ip: string,
  secret: string,
  expectedHostname: string,
  fetchImpl: typeof fetch,
): Promise<boolean> {
  const response = token?.trim() ?? "";
  if (response === "") return false;
  const body = new URLSearchParams({ secret, response });
  if (ip && ip !== "unknown") body.set("remoteip", ip);
  try {
    const res = await fetchImpl(SITEVERIFY_URL, { method: "POST", body });
    const data = (await res.json()) as {
      success?: unknown;
      hostname?: unknown;
    };
    return data.success === true && data.hostname === expectedHostname;
  } catch {
    return false;
  }
}
