/**
 * 3480 — „Schreib uns“ without the app (card 2.3.10): what the visitor's
 * browser does before a message leaves it. Pure — no request here (those are
 * in `support-outside-net.ts`), no app store, no word list: the public page's
 * bundle carries it.
 *
 *   * `sealMessage` — text and the optional reply address, sealed for CC's
 *     support intake: ECDH P-256 with a fresh key per message, HKDF-SHA256,
 *     AES-256-GCM. Only CC holds the private half (server/supportOutside.ts
 *     `umschlagOeffnen`); our app server keeps the envelope until CC fetched
 *     it and cannot read it (S1).
 *   * `solveWork` — the proof of work against spam: a number such that
 *     SHA-256 over challenge, envelope and number starts with `bits` zero
 *     bits. Our own SHA-256 below: WebCrypto's digest is a promise per try
 *     and several times slower; the prefix's full blocks are hashed once.
 *
 * The same strings as signaling-server/support-outside.js (`powInput`,
 * `readSealed`) — `signaling-server/support-outside.smoke.mjs` seals and
 * solves with THIS file and checks it there.
 */

export const SUPPORT_OUTSIDE_TEXT_MAX = 4000;
export const SUPPORT_OUTSIDE_REPLY_MAX = 200;
const HKDF_SALT = "aregoland-support-outside";
const HKDF_INFO = "v1";
const AAD = "aregoland-support-outside-v1";

export interface PublicJwk { kty: "EC"; crv: "P-256"; x: string; y: string }
export interface SealedMessage { v: 1; epk: PublicJwk; iv: string; ct: string }

const enc = new TextEncoder();

export function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A plain-looking e-mail address — what the form takes as a reply address. */
export function replyAddressOk(s: string): boolean {
  const t = s.trim();
  return t.length <= SUPPORT_OUTSIDE_REPLY_MAX && /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/.test(t);
}

/** Seals `{ text, reply }` for the support intake's public key. */
export async function sealMessage(key: PublicJwk, message: { text: string; reply: string }): Promise<SealedMessage> {
  const subtle = globalThis.crypto.subtle;
  const empfaenger = await subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: key.x, y: key.y, ext: true }, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const eph = (await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const geteilt = await subtle.deriveBits({ name: "ECDH", public: empfaenger }, eph.privateKey, 256);
  const ikm = await subtle.importKey("raw", geteilt, "HKDF", false, ["deriveKey"]);
  const aes = await subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: enc.encode(HKDF_SALT), info: enc.encode(HKDF_INFO) },
    ikm, { name: "AES-GCM", length: 256 }, false, ["encrypt"],
  );
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const klar = enc.encode(JSON.stringify({ text: message.text, reply: message.reply }));
  const ct = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(AAD) }, aes, klar));
  const epk = (await subtle.exportKey("jwk", eph.publicKey)) as JsonWebKey;
  return { v: 1, epk: { kty: "EC", crv: "P-256", x: String(epk.x), y: String(epk.y) }, iv: b64url(iv), ct: b64url(ct) };
}

// ── SHA-256 ────────────────────────────────────────────────────────────────

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const H0 = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
const W = new Uint32Array(64);

function compress(h: Uint32Array, block: Uint8Array, off: number): void {
  for (let i = 0; i < 16; i++) {
    const j = off + i * 4;
    W[i] = (block[j] << 24) | (block[j + 1] << 16) | (block[j + 2] << 8) | block[j + 3];
  }
  for (let i = 16; i < 64; i++) {
    const a = W[i - 15], b = W[i - 2];
    const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
    const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
    W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
  }
  let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
  for (let i = 0; i < 64; i++) {
    const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
    const t1 = (hh + S1 + ((e & f) ^ (~e & g)) + K[i] + W[i]) | 0;
    const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
    const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
    hh = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
  }
  h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
  h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + hh) | 0;
}

/** A prefix hashed up to its last full block — the start for many messages that share it. */
interface Midstate { h: Uint32Array; rest: Uint8Array; done: number }

function midstate(prefix: Uint8Array): Midstate {
  const h = new Uint32Array(H0);
  const voll = prefix.length - (prefix.length % 64);
  for (let off = 0; off < voll; off += 64) compress(h, prefix, off);
  return { h, rest: prefix.slice(voll), done: voll };
}

const tail = new Uint8Array(128);
const work = new Uint32Array(8);

/** SHA-256 of prefix + suffix, from the prefix's midstate; the first word of the digest (big-endian). */
function digestFrom(m: Midstate, suffix: Uint8Array, out?: Uint8Array): number {
  work.set(m.h);
  const n = m.rest.length + suffix.length;
  const bloecke = n + 9 > 64 ? 2 : 1;
  tail.fill(0, 0, bloecke * 64);
  tail.set(m.rest, 0);
  tail.set(suffix, m.rest.length);
  tail[n] = 0x80;
  const bits = (m.done + n) * 8;
  const end = bloecke * 64;
  tail[end - 4] = (bits >>> 24) & 0xff; tail[end - 3] = (bits >>> 16) & 0xff;
  tail[end - 2] = (bits >>> 8) & 0xff; tail[end - 1] = bits & 0xff;
  tail[end - 5] = Math.floor(bits / 2 ** 32) & 0xff;
  compress(work, tail, 0);
  if (bloecke === 2) compress(work, tail, 64);
  if (out) for (let i = 0; i < 8; i++) { out[i * 4] = work[i] >>> 24; out[i * 4 + 1] = (work[i] >>> 16) & 0xff; out[i * 4 + 2] = (work[i] >>> 8) & 0xff; out[i * 4 + 3] = work[i] & 0xff; }
  return work[0] >>> 0;
}

/** SHA-256 of a string as hex — the envelope's fingerprint in the work. */
export function sha256Hex(s: string): string {
  const out = new Uint8Array(32);
  const bytes = enc.encode(s);
  // A long string: hash all full blocks through the midstate, the rest as suffix.
  const voll = bytes.length - (bytes.length % 64);
  digestFrom(midstate(bytes.subarray(0, voll)), bytes.subarray(voll), out);
  return Array.from(out, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The string the work is done on — the same as `powInput` in signaling-server/support-outside.js. */
export function powInput(challenge: string, ctHash: string, nonce: string): string {
  return `${challenge}.${ctHash}.${nonce}`;
}

function zeroBitsOk(first: number, rest: Uint8Array, bits: number): boolean {
  if (bits <= 32) return bits === 0 || first >>> (32 - bits) === 0;
  if (first !== 0) return false;
  let left = bits - 32;
  for (let i = 4; left > 0; i++) {
    if (left >= 8) { if (rest[i] !== 0) return false; left -= 8; }
    else return rest[i] >>> (8 - left) === 0;
  }
  return true;
}

/**
 * One turn back to the page. Through a message, not `setTimeout`: a page in
 * the background gets its timers held to one a second or rarer, and 18 bits
 * are some sixty turns — a hidden tab ran past the 90 s of its round (3745).
 */
function yieldToPage(): Promise<void> {
  if (typeof MessageChannel === "undefined") return new Promise((r) => setTimeout(r, 0));
  return new Promise((r) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = () => { ch.port1.close(); r(); };
    ch.port2.postMessage(0);
  });
}

/** How long one stretch of work runs before the page gets its turn. */
const SLICE_MS = 40;

/**
 * Counts up until SHA-256(powInput(challenge, sha256(ct), n)) starts with
 * `bits` zero bits. Yields to the page after each stretch of `SLICE_MS` so
 * the page stays answerable; `onTry` hears how far it got. Throws when aborted.
 */
export async function solveWork(
  challenge: string, sealed: SealedMessage, bits: number,
  opts: { signal?: AbortSignal; onTry?: (tries: number) => void } = {},
): Promise<string> {
  const m = midstate(enc.encode(powInput(challenge, sha256Hex(sealed.ct), "")));
  const out = new Uint8Array(32);
  for (let n = 0; ; ) {
    const until = Date.now() + SLICE_MS;
    do {
      const bis = n + 1000;
      for (; n < bis; n++) {
        const first = digestFrom(m, enc.encode(String(n)), bits > 32 ? out : undefined);
        if (zeroBitsOk(first, out, bits)) return String(n);
      }
    } while (Date.now() < until);
    if (opts.signal?.aborted) throw new Error("aborted");
    opts.onTry?.(n);
    await yieldToPage();
  }
}
