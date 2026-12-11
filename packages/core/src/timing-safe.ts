/**
 * Constant-time string compare for secrets (tokens, service credentials).
 * One shared copy for agency-api and wa-gateway (audit AR-08): a fix lands in both.
 * Compares UTF-8 bytes; a length difference is folded into the result without an early exit.
 */
export function timingSafeEqualString(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const left = enc.encode(a);
  const right = enc.encode(b);
  const max = Math.max(left.length, right.length, 1);
  const padL = new Uint8Array(max);
  const padR = new Uint8Array(max);
  padL.set(left);
  padR.set(right);
  let mismatch = left.length === right.length ? 0 : 1;
  for (let i = 0; i < max; i += 1) {
    mismatch |= padL[i]! ^ padR[i]!;
  }
  return mismatch === 0;
}
