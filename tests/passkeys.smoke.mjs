// Passkeys in the vault (597cu) — `lib/passwords/webauthn.ts` and `passkeys.ts`.
//
// Guards, each checked by an independent verifier written here (an own CBOR
// reader, node's own ECDSA verify — not our code checking itself):
//   • creation: the attestation object is CBOR {fmt:"none", attStmt:{}, authData};
//     authData = SHA-256(rpId) | flags UP·UV·BE·BS·AT | counter 0 | AAGUID 0 |
//     credId | COSE key (kty 2, alg -7, crv 1, x, y) of the new key;
//   • sign-in: authData without AT, the DER signature verifies over
//     authData | SHA-256(clientDataJSON) with the public key from the COSE key —
//     and fails for another challenge;
//   • DER encoding of r|s with leading zero / high bit;
//   • the rpId rule: host itself or a parent — never a public suffix or a
//     look-alike;
//   • the store: shape check (a key without `d` is no passkey), add/remove,
//     deleting an entry takes its passkeys, its own pot `vault_passkey`.
//
// Runs as:  npx tsx tests/passkeys.smoke.mjs

import { createHash, createPublicKey, verify } from "node:crypto";

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };

const W = await import("../src/app/lib/passwords/webauthn.ts");
const P = await import("../src/app/lib/passwords/passkeys.ts");
P.initPasskeysSync();

let fail = 0;
const ok = (cond, msg) => { if (cond) console.log(`  ✓ ${msg}`); else { fail++; console.log(`  ✗ ${msg}`); } };
const sha = (b) => new Uint8Array(createHash("sha256").update(b).digest());
const eq = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);

// ── an independent CBOR reader (ints, strings, bytes, arrays, maps) ──────────
function cbor(buf) {
  let i = 0;
  const len = (ai) => {
    if (ai < 24) return ai;
    if (ai === 24) return buf[i++];
    if (ai === 25) { const v = (buf[i] << 8) | buf[i + 1]; i += 2; return v; }
    if (ai === 26) { const v = ((buf[i] << 24) >>> 0) + (buf[i + 1] << 16) + (buf[i + 2] << 8) + buf[i + 3]; i += 4; return v; }
    throw new Error("cbor len");
  };
  const item = () => {
    const b = buf[i++];
    const major = b >> 5, n = len(b & 31);
    if (major === 0) return n;
    if (major === 1) return -1 - n;
    if (major === 2) { const v = buf.slice(i, i + n); i += n; return v; }
    if (major === 3) { const v = new TextDecoder().decode(buf.slice(i, i + n)); i += n; return v; }
    if (major === 4) return Array.from({ length: n }, item);
    if (major === 5) { const m = new Map(); for (let k = 0; k < n; k++) { const key = item(); m.set(key, item()); } return m; }
    throw new Error("cbor major " + major);
  };
  const v = item();
  return { value: v, used: i };
}

// ── creation ─────────────────────────────────────────────────────────────────
const key = await W.makePasskeyKey();
const { attestationObject } = await W.attestationObject("github.com", key, true);
const att = cbor(attestationObject).value;
ok(att.get("fmt") === "none" && att.get("attStmt") instanceof Map && att.get("attStmt").size === 0, "attestation: fmt none, empty statement");
const ad = att.get("authData");
ok(eq(ad.slice(0, 32), sha(Buffer.from("github.com"))), "authData starts with SHA-256(rpId)");
ok(ad[32] === (0x01 | 0x04 | 0x08 | 0x10 | 0x40), "flags: UP, UV, BE, BS, AT");
ok(eq(ad.slice(33, 37), new Uint8Array(4)), "counter 0");
ok(eq(ad.slice(37, 53), new Uint8Array(16)), "AAGUID all zeros");
const idLen = (ad[53] << 8) | ad[54];
const credId = ad.slice(55, 55 + idLen);
ok(idLen === 16 && W.toB64url(credId) === key.credentialId, "credential id length and value");
const cose = cbor(ad.slice(55 + idLen));
ok(cose.used === ad.length - 55 - idLen, "nothing after the COSE key");
const ck = cose.value;
ok(ck.get(1) === 2 && ck.get(3) === -7 && ck.get(-1) === 1, "COSE: kty EC2, alg ES256, crv P-256");
ok(W.toB64url(ck.get(-2)) === key.publicJwk.x && W.toB64url(ck.get(-3)) === key.publicJwk.y, "COSE x/y are the new key's");
const publicKey = createPublicKey({ key: { kty: "EC", crv: "P-256", x: W.toB64url(ck.get(-2)), y: W.toB64url(ck.get(-3)) }, format: "jwk" });

// ── sign-in ──────────────────────────────────────────────────────────────────
const challenge = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
const clientData = W.clientDataJSON("webauthn.get", challenge, "https://github.com");
const cd = JSON.parse(new TextDecoder().decode(clientData));
ok(cd.type === "webauthn.get" && cd.challenge === "AQIDBAUGBwg" && cd.origin === "https://github.com" && cd.crossOrigin === false, "clientDataJSON as a browser makes it");
const a = await W.assertion("github.com", key.privateJwk, clientData, true);
ok(a.authenticatorData.length === 37 && a.authenticatorData[32] === (0x01 | 0x04 | 0x08 | 0x10), "assertion authData: 37 bytes, UP·UV·BE·BS, no AT");
const signed = Buffer.concat([Buffer.from(a.authenticatorData), Buffer.from(sha(clientData))]);
ok(verify("sha256", signed, publicKey, Buffer.from(a.signature)), "the DER signature verifies with the public key (node)");
const other = Buffer.concat([Buffer.from(a.authenticatorData), Buffer.from(sha(W.clientDataJSON("webauthn.get", new Uint8Array([9]), "https://github.com")))]);
ok(!verify("sha256", other, publicKey, Buffer.from(a.signature)), "and not for another challenge");
const noUv = await W.assertion("github.com", key.privateJwk, clientData, false);
ok((noUv.authenticatorData[32] & 0x04) === 0, "without verification UV stays off");

// ── DER ──────────────────────────────────────────────────────────────────────
const raw = new Uint8Array(64); raw[0] = 0x80; raw[32] = 0; raw[33] = 0x01;
const der = W.derSignature(raw);
ok(der[0] === 0x30 && der[2] === 0x02 && der[3] === 33 && der[4] === 0 && der[5] === 0x80, "r with the high bit gets a leading zero");
ok(der[2 + 2 + 33] === 0x02 && der[2 + 2 + 33 + 1] === 31, "s with a leading zero byte is shortened");

// ── the rpId rule ────────────────────────────────────────────────────────────
ok(W.rpIdAllowed("github.com", "github.com") && W.rpIdAllowed("github.com", "login.github.com"), "the host itself and a subdomain may use github.com");
ok(!W.rpIdAllowed("github.com", "github.com.evil.example") && !W.rpIdAllowed("github.com", "evilgithub.com"), "look-alikes may not");
ok(!W.rpIdAllowed("co.uk", "shop.example.co.uk") && !W.rpIdAllowed("com", "github.com"), "a public suffix is never an rpId");
ok(W.rpIdAllowed("example.co.uk", "shop.example.co.uk") && !W.rpIdAllowed("login.github.com", "github.com"), "a parent yes, a child of the host no");

// ── the store ────────────────────────────────────────────────────────────────
const rec = { id: key.credentialId, entryId: "e1", rpId: "GitHub.com", userName: "aras", userHandle: "dXNlcg", privateKey: key.privateJwk, createdAt: "2026-10-19T08:00:00Z", createdOn: "Pixel 8" };
const saved = P.addPasskey(rec);
ok(!!saved && saved.rpId === "github.com", "a passkey is stored, the site in lower case");
ok(P.addPasskey({ ...rec, id: "x2", privateKey: key.publicJwk }) === undefined, "a key without the private part is no passkey");
P.addPasskey({ ...rec, id: "x3", entryId: "e2" });
ok(P.passkeysOf("e1").length === 1 && P.loadPasskeys().length === 2, "passkeys per entry");
ok(P.removePasskeysOf("e1") && P.loadPasskeys().length === 1, "deleting an entry takes its passkeys");
ok(P.removePasskey("x3") && P.loadPasskeys().length === 0, "one passkey deleted");
ok(P.POT_VAULT_PASSKEY === "vault_passkey" && String(P.VAULT_PASSKEYS_KEY) === "aregoland_vault_passkeys", "own key and pot");

if (fail) { console.log(`\npasskeys: ${fail} check(s) red`); process.exit(1); }
console.log("\npasskeys: all checks green");
