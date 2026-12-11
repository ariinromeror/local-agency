// Descifra un aviso aes128gcm (RFC 8188 + RFC 8291) del lado del receptor.
const enc = new TextEncoder();

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

async function hkdf(
  salt: Uint8Array,
  ikm: Uint8Array,
  info: Uint8Array,
  bytes: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt, info },
    key,
    bytes * 8,
  );
  return new Uint8Array(bits);
}

export async function descifrar(
  body: ArrayBuffer,
  receptor: CryptoKeyPair,
  auth: Uint8Array,
): Promise<string> {
  const data = new Uint8Array(body);
  const salt = data.slice(0, 16);
  const idlen = data[20];
  const asPublic = data.slice(21, 21 + idlen);
  const cifrado = data.slice(21 + idlen);

  const uaPublic = new Uint8Array(
    await crypto.subtle.exportKey("raw", receptor.publicKey),
  );
  const emisor = await crypto.subtle.importKey(
    "raw",
    asPublic,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const secreto = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: emisor },
      receptor.privateKey,
      256,
    ),
  );

  const keyInfo = concat(enc.encode("WebPush: info\0"), uaPublic, asPublic);
  const ikm = await hkdf(auth, secreto, keyInfo, 32);
  const cek = await hkdf(
    salt,
    ikm,
    enc.encode("Content-Encoding: aes128gcm\0"),
    16,
  );
  const nonce = await hkdf(
    salt,
    ikm,
    enc.encode("Content-Encoding: nonce\0"),
    12,
  );

  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, [
    "decrypt",
  ]);
  const plano = new Uint8Array(
    await crypto.subtle.decrypt({ name: "AES-GCM", iv: nonce }, aes, cifrado),
  );
  let fin = plano.length;
  while (fin > 0 && plano[fin - 1] === 0) fin--;
  if (plano[fin - 1] !== 2) throw new Error("relleno inválido");
  return new TextDecoder().decode(plano.slice(0, fin - 1));
}
