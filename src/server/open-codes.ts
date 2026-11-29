// How `skeinwise open` (and `serve --open`) hand the page the run token without putting it on a command line, where
// any program on this computer could read it in the process list. The opener asks the server for a one-time code with
// the token header, and opens the address with the code instead: `/?code=…`. The page trades the code for the token at
// POST /api/code, keeps the token in memory, and takes the code out of the address bar.
//
// A code works once, for 60 seconds, and the server keeps only its SHA-256, in memory: a restart forgets every code.
//
// And how `open` knows it has found its own server before it sends the token anywhere: GET /api/identity answers with
// the record's id, the server's pid, and an HMAC of the opener's nonce under the run token, which only a server that
// holds the token can make.

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const CODE_SECONDS = 60;
const CODE = /^[0-9a-f]{64}$/;
/** More live codes than anyone opens in a minute: past it, the oldest go first. */
const MOST = 32;

const digest = (code: string) => createHash('sha256').update(code, 'utf8').digest('hex');

export class OpenCodes {
  /** Each live code's SHA-256, and when it runs out (ms). */
  readonly #codes = new Map<string, number>();

  /** A new code, good once for 60 seconds. */
  mint(now = Date.now()): string {
    for (const [hash, until] of this.#codes) if (until <= now) this.#codes.delete(hash);
    while (this.#codes.size >= MOST) this.#codes.delete(this.#codes.keys().next().value!);
    const code = randomBytes(32).toString('hex');
    this.#codes.set(digest(code), now + CODE_SECONDS * 1000);
    return code;
  }

  /** Whether this is a live code; it is used up either way. */
  take(code: unknown, now = Date.now()): boolean {
    if (typeof code !== 'string' || !CODE.test(code)) return false;
    const hash = digest(code);
    const until = this.#codes.get(hash);
    this.#codes.delete(hash);
    return until !== undefined && until > now;
  }
}

const NONCE = /^[0-9a-f]{32,128}$/;

/** The proof GET /api/identity gives for a nonce: an HMAC under the run token, kept apart from any other use of it. */
export function identityProof(token: string, nonce: string): string | null {
  if (!NONCE.test(nonce)) return null;
  return createHmac('sha256', token).update(`skeinwise identity ${nonce}`, 'utf8').digest('hex');
}

/** Whether `proof` is what a server holding `token` gives for `nonce`, compared in constant time. */
export function provesToken(token: string, nonce: string, proof: unknown): boolean {
  const want = identityProof(token, nonce);
  if (!want || typeof proof !== 'string' || proof.length !== want.length) return false;
  return timingSafeEqual(Buffer.from(proof, 'utf8'), Buffer.from(want, 'utf8'));
}
