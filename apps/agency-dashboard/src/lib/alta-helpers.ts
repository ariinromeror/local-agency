/**
 * What can be a Cloudflare Pages project name: lowercase letters, digits and dashes, 2 to 58
 * characters, not starting or ending with a dash (the same rule as publish-store's PROJECT_RE).
 */
const PROJECT_RE = /^[a-z0-9][a-z0-9-]{0,56}[a-z0-9]$/;

/** The web the first publication will create for a store: https://<code>.mimbri.com, or null. */
export function proposedSiteUrl(slug: string): string | null {
  return PROJECT_RE.test(slug) ? `https://${slug}.mimbri.com` : null;
}

/** The host of a web address; when it is not an address, the text as it came. */
export function siteHost(siteUrl: string): string {
  const text = siteUrl.trim();
  try {
    return new URL(text).host;
  } catch {
    return text;
  }
}
