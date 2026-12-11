/**
 * Firma SigV4 en la cadena de consulta (URL prefirmada) con Web Crypto.
 * Sirve en Workers y en Node; no depende de ningún SDK.
 */

const encoder = new TextEncoder();

function rfc3986(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function hex(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function hmac(
  key: ArrayBuffer | string,
  data: string,
): Promise<ArrayBuffer> {
  const raw = typeof key === "string" ? encoder.encode(key) : key;
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    raw,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(data));
}

async function sha256Hex(data: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(data)));
}

export type PresignUrlArgs = {
  method: string;
  host: string;
  path: string;
  region: string;
  service: string;
  headers: Record<string, string>;
  accessKeyId: string;
  secretAccessKey: string;
  now: Date;
  expiresSeconds: number;
};

/** URL prefirmada con SigV4 (`UNSIGNED-PAYLOAD`). `host` siempre se firma. */
export async function presignUrl(args: PresignUrlArgs): Promise<string> {
  const stamp = args.now
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d+/, "");
  const day = stamp.slice(0, 8);
  const scope = `${day}/${args.region}/${args.service}/aws4_request`;

  const headers: Record<string, string> = { host: args.host };
  for (const [name, value] of Object.entries(args.headers)) {
    headers[name.toLowerCase()] = value.trim().replace(/\s+/g, " ");
  }
  const names = Object.keys(headers).sort();
  const signedHeaders = names.join(";");

  const query: Record<string, string> = {
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${args.accessKeyId}/${scope}`,
    "X-Amz-Date": stamp,
    "X-Amz-Expires": String(args.expiresSeconds),
    "X-Amz-SignedHeaders": signedHeaders,
  };
  const canonicalQuery = Object.keys(query)
    .sort()
    .map((k) => `${rfc3986(k)}=${rfc3986(query[k] as string)}`)
    .join("&");

  const canonicalPath = args.path
    .split("/")
    .map((segment) => rfc3986(segment))
    .join("/");
  const canonicalRequest = [
    args.method.toUpperCase(),
    canonicalPath,
    canonicalQuery,
    names.map((n) => `${n}:${headers[n]}\n`).join(""),
    signedHeaders,
    "UNSIGNED-PAYLOAD",
  ].join("\n");

  const stringToSign = [
    "AWS4-HMAC-SHA256",
    stamp,
    scope,
    await sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = await hmac(`AWS4${args.secretAccessKey}`, day);
  const kRegion = await hmac(kDate, args.region);
  const kService = await hmac(kRegion, args.service);
  const kSigning = await hmac(kService, "aws4_request");
  const signature = hex(await hmac(kSigning, stringToSign));

  return `https://${args.host}${canonicalPath}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

export type PresignPutArgs = {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  key: string;
  contentType: string;
  contentLength: number;
  cacheControl: string;
  now: Date;
  expiresSeconds: number;
};

/** URL para subir un objeto a R2 con un PUT: tamaño, tipo y caché quedan firmados. */
export function presignPut(args: PresignPutArgs): Promise<string> {
  return presignUrl({
    method: "PUT",
    host: `${args.accountId}.r2.cloudflarestorage.com`,
    path: `/${args.bucket}/${args.key}`,
    region: "auto",
    service: "s3",
    headers: {
      "cache-control": args.cacheControl,
      "content-length": String(args.contentLength),
      "content-type": args.contentType,
    },
    accessKeyId: args.accessKeyId,
    secretAccessKey: args.secretAccessKey,
    now: args.now,
    expiresSeconds: args.expiresSeconds,
  });
}
