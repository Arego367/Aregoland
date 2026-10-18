/**
 * Our own WebAuthn authenticator (597cu, passkeys in the vault) — no
 * third-party code. What a platform authenticator does, for a passkey that
 * lives in the vault: make an ES256 key pair (P-256), hand out the attestation
 * („none") at creation, sign assertions at sign-in.
 *
 * Wire formats (W3C WebAuthn Level 3, CTAP2 CBOR):
 * - authenticator data = SHA-256(rpId) | flags | signCount (4, big endian)
 *   [| AAGUID (16) | credId length (2) | credId | COSE public key]
 * - flags: UP (user present) 0x01, UV (user verified) 0x04, BE (backup
 *   eligible) 0x08, BS (backed up) 0x10, AT (attested data) 0x40 — a vault
 *   passkey is synced, so BE and BS are always set;
 * - signCount stays 0: the extension never writes back (597al), so a counter
 *   could not be kept in step — 0 is the specification's „no counter";
 * - the signature is ECDSA P-256 / SHA-256 over authData | SHA-256(clientDataJSON),
 *   DER-encoded as the specification wants (WebCrypto gives raw r|s).
 */

import { registrableDomain } from "./domain-match";

const enc = new TextEncoder();

export const FLAG_UP = 0x01;
export const FLAG_UV = 0x04;
export const FLAG_BE = 0x08;
export const FLAG_BS = 0x10;
export const FLAG_AT = 0x40;
/** No vendor AAGUID: all zeros (the specification's value for „not stated"). */
export const AAGUID = new Uint8Array(16);
/** COSE algorithm ES256. */
export const COSE_ES256 = -7;

// ── base64url ────────────────────────────────────────────────────────────────

export function toB64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64url(text: string): Uint8Array {
  const s = atob(text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "="));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

// ── CBOR (the subset CTAP2 needs: ints, byte/text strings, maps) ─────────────

type CborValue = number | string | Uint8Array | CborValue[] | Map<CborValue, CborValue>;

function head(major: number, n: number): number[] {
  if (n < 24) return [(major << 5) | n];
  if (n < 0x100) return [(major << 5) | 24, n];
  if (n < 0x10000) return [(major << 5) | 25, n >> 8, n & 0xff];
  return [(major << 5) | 26, (n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
}

export function cborEncode(v: CborValue): Uint8Array {
  const out: number[] = [];
  const put = (x: CborValue): void => {
    if (typeof x === "number") {
      if (!Number.isInteger(x)) throw new Error("cbor_int_only");
      out.push(...(x >= 0 ? head(0, x) : head(1, -1 - x)));
    } else if (typeof x === "string") {
      const b = enc.encode(x);
      out.push(...head(3, b.length), ...b);
    } else if (x instanceof Uint8Array) {
      out.push(...head(2, x.length), ...x);
    } else if (Array.isArray(x)) {
      out.push(...head(4, x.length));
      x.forEach(put);
    } else {
      out.push(...head(5, x.size));
      for (const [k, val] of x) {
        put(k);
        put(val);
      }
    }
  };
  put(v);
  return new Uint8Array(out);
}

// ── pieces ───────────────────────────────────────────────────────────────────

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
}

/** The COSE_Key of an EC2 P-256 public key (kty 2, alg -7, crv 1, x, y). */
export function coseKey(publicJwk: JsonWebKey): Uint8Array {
  if (!publicJwk.x || !publicJwk.y) throw new Error("cose_no_point");
  return cborEncode(new Map<CborValue, CborValue>([[1, 2], [3, COSE_ES256], [-1, 1], [-2, fromB64url(publicJwk.x)], [-3, fromB64url(publicJwk.y)]]));
}

export async function authenticatorData(rpId: string, flags: number, attested?: { credentialId: Uint8Array; publicJwk: JsonWebKey }): Promise<Uint8Array> {
  const count = new Uint8Array(4); // signCount 0
  const base = concat(await sha256(enc.encode(rpId)), new Uint8Array([flags | (attested ? FLAG_AT : 0)]), count);
  if (!attested) return base;
  const len = new Uint8Array([attested.credentialId.length >> 8, attested.credentialId.length & 0xff]);
  return concat(base, AAGUID, len, attested.credentialId, coseKey(attested.publicJwk));
}

/** Raw r|s (64 bytes) → ASN.1 DER SEQUENCE { INTEGER r, INTEGER s }. */
export function derSignature(raw: Uint8Array): Uint8Array {
  const int = (b: Uint8Array): Uint8Array => {
    let i = 0;
    while (i < b.length - 1 && b[i] === 0) i++;
    const v = b.slice(i);
    return v[0] & 0x80 ? concat(new Uint8Array([0x02, v.length + 1, 0]), v) : concat(new Uint8Array([0x02, v.length]), v);
  };
  const r = int(raw.slice(0, 32));
  const s = int(raw.slice(32, 64));
  return concat(new Uint8Array([0x30, r.length + s.length]), r, s);
}

// ── the rpId rule ────────────────────────────────────────────────────────────

/**
 * May a page on `host` use passkeys of `rpId`? The rpId must be the host itself
 * or a parent domain of it — and never a public suffix (`co.uk`, `com`): the
 * registrable domain of both must be the same (WebAuthn §5.1.3 step 8 / §13.4.9).
 */
export function rpIdAllowed(rpId: string, host: string): boolean {
  const rp = rpId.trim().toLowerCase().replace(/\.$/, "");
  const h = host.trim().toLowerCase().replace(/\.$/, "");
  if (!rp || !h || !rp.includes(".")) return false;
  if (h !== rp && !h.endsWith(`.${rp}`)) return false;
  return registrableDomain(rp) === registrableDomain(h) && rp.length >= registrableDomain(h).length;
}

/** The clientDataJSON a browser would make — for the extension, which answers in the browser's place. */
export function clientDataJSON(type: "webauthn.get" | "webauthn.create", challenge: Uint8Array, origin: string): Uint8Array {
  return enc.encode(JSON.stringify({ type, challenge: toB64url(challenge), origin, crossOrigin: false }));
}

// ── create and get ───────────────────────────────────────────────────────────

export interface NewPasskeyKey {
  credentialId: string;
  privateJwk: JsonWebKey;
  publicJwk: JsonWebKey;
}

/** A new key pair and credential id (16 random bytes). */
export async function makePasskeyKey(): Promise<NewPasskeyKey> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"])) as CryptoKeyPair;
  const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const full = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return {
    credentialId: toB64url(crypto.getRandomValues(new Uint8Array(16))),
    privateJwk,
    publicJwk: { kty: "EC", crv: "P-256", x: full.x, y: full.y },
  };
}

/** The attestation object at creation: fmt „none", empty statement, authData with the new key. */
export async function attestationObject(rpId: string, key: NewPasskeyKey, userVerified: boolean): Promise<{ attestationObject: Uint8Array; authData: Uint8Array }> {
  const authData = await authenticatorData(rpId, FLAG_UP | (userVerified ? FLAG_UV : 0) | FLAG_BE | FLAG_BS, {
    credentialId: fromB64url(key.credentialId),
    publicJwk: key.publicJwk,
  });
  const obj = cborEncode(new Map<CborValue, CborValue>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]));
  return { attestationObject: obj, authData };
}

/** Sign in: authenticator data and the DER signature over authData | SHA-256(clientDataJSON). */
export async function assertion(
  rpId: string,
  privateJwk: JsonWebKey,
  clientData: Uint8Array,
  userVerified: boolean,
): Promise<{ authenticatorData: Uint8Array; signature: Uint8Array }> {
  const authData = await authenticatorData(rpId, FLAG_UP | (userVerified ? FLAG_UV : 0) | FLAG_BE | FLAG_BS);
  const key = await crypto.subtle.importKey("jwk", privateJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const signed = concat(authData, await sha256(clientData));
  const raw = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, signed as BufferSource));
  return { authenticatorData: authData, signature: derSignature(raw) };
}
