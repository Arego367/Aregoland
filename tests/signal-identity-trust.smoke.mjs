// 2943 (C4): the libsignal identity trust rule (signal-store.ts).
//
// Sichert ab:
//   • No blind first use: an unknown peer without a verified bundle and without
//     a first-use grant is NOT trusted.
//   • A first-use grant admits only the named peer's own address (`name` /
//     `name.1`), not another device number, not another peer, and it expires.
//   • A key that differs from the stored one is rejected (no silent re-key),
//     even when a first-use grant stands.
//   • A re-key is accepted only when it IS the key of the verified bundle; a
//     key that differs from the bundle is rejected even if it matches storage.
//
// Läuft als:  npx tsx tests/signal-identity-trust.smoke.mjs

import { webcrypto } from "node:crypto";

if (!globalThis.crypto) globalThis.crypto = webcrypto;
globalThis.window = globalThis;

const { decideIdentityTrust, firstUseAdmits, FIRST_USE_TTL_MS } =
  await import("../src/app/lib/signal/signal-store.ts");

let failed = 0;
function check(name, ok, why = "") {
  if (ok) console.log(`  ok  ${name}`);
  else { failed++; console.error(`  FAIL ${name}${why ? ` — ${why}` : ""}`); }
}

const key = (...bytes) => new Uint8Array(bytes).buffer;
const b64 = (buf) => Buffer.from(new Uint8Array(buf)).toString("base64");

const A = key(5, 1, 2, 3, 4);
const B = key(5, 9, 9, 9, 9);

// ── 1. first use ────────────────────────────────────────────────────────────
check("1a unknown peer, no bundle, no grant → not trusted",
  decideIdentityTrust(A, null, null, false) === false);
check("1b unknown peer, no bundle, live first-use grant → trusted",
  decideIdentityTrust(A, null, null, true) === true);
check("1c unknown peer with verified bundle → trusted iff the bundle key",
  decideIdentityTrust(A, b64(A), null, false) === true
  && decideIdentityTrust(B, b64(A), null, false) === false);
check("1d a first-use grant does not override a verified bundle",
  decideIdentityTrust(B, b64(A), null, true) === false);

// ── 2. mismatch against the stored key ─────────────────────────────────────
check("2a same stored key, no bundle → trusted",
  decideIdentityTrust(A, null, A, false) === true);
check("2b different stored key, no bundle → rejected",
  decideIdentityTrust(B, null, A, false) === false);
check("2c different stored key, first-use grant → still rejected",
  decideIdentityTrust(B, null, A, true) === false);

// ── 3. re-key only with a verified bundle ──────────────────────────────────
check("3a re-key to the verified bundle key → accepted",
  decideIdentityTrust(B, b64(B), A, false) === true);
check("3b stored key that is NOT the bundle key → rejected",
  decideIdentityTrust(A, b64(B), A, false) === false);

// ── 4. first-use grants are narrow and expire ──────────────────────────────
const now = 1_000_000;
const grants = new Map([["AC-PEER", now + FIRST_USE_TTL_MS]]);
check("4a grant admits the bare name", firstUseAdmits(grants, "AC-PEER", now) === true);
check("4b grant admits the device-1 address", firstUseAdmits(grants, "AC-PEER.1", now) === true);
check("4c grant does not admit another device number", firstUseAdmits(grants, "AC-PEER.2", now) === false);
check("4d grant does not admit another peer", firstUseAdmits(grants, "AC-OTHER.1", now) === false);
check("4e grant expires after the TTL",
  firstUseAdmits(grants, "AC-PEER.1", now + FIRST_USE_TTL_MS) === false && !grants.has("AC-PEER"));
check("4f TTL is short (≤ 2 min)", FIRST_USE_TTL_MS > 0 && FIRST_USE_TTL_MS <= 120_000);

if (failed) {
  console.error(`\n${failed} check(s) failed`);
  process.exit(1);
}
console.log("\nsignal-identity-trust: all checks passed");
