/**
 * Direcciones a las que el order-worker puede mandar un aviso push. El navegador del dueño elige su
 * `endpoint`, así que sin esta lista un dueño podría hacer que el Worker llame a cualquier dirección.
 */

const MAX_ENDPOINT_LENGTH = 2048;

const EXACT_HOSTS = new Set([
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
  "web.push.apple.com",
]);

const HOST_SUFFIXES = [
  ".push.apple.com",
  ".push.services.mozilla.com",
  ".notify.windows.com",
];

/** `https` (sin usuario ni puerto) hacia un servicio de push conocido: Google, Mozilla, Apple o Windows. */
export function isPushEndpoint(value: unknown): value is string {
  if (typeof value !== "string" || value.length > MAX_ENDPOINT_LENGTH) {
    return false;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username !== "" || url.password !== "" || url.port !== "") {
    return false;
  }
  const host = url.hostname;
  return (
    EXACT_HOSTS.has(host) ||
    HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))
  );
}
