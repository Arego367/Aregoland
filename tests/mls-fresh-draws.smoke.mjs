// 3790 — the app's MLS holds when WebCrypto refuses a fresh key now and then.
//
// Measured 24.10.2026 on the Linux shell (WebKitGTK, test device kind2):
// house.mls-remove went red in step `group` with „xt: The operation failed for
// an operation-specific reason" — `xt` is @hpke's NotSupportedError around
// `crypto.subtle.generateKey('X25519', …)`, which threw OperationError while a
// KeyPackage was built. ts-mls hands the refusal straight up, so one refused
// draw stopped the KeyPackage, the Welcome or the commit.
// src/app/lib/mls/ciphersuite-impl.ts draws again (MLS_FRESH_DRAWS).
//
// Here WebCrypto refuses every second X25519/Ed25519 key it is asked to make,
// the way WebKitGTK did once:
//   1) the scenario's whole run (mls-lifecycle.ts: group of three, the founder
//      removes one, the next message) goes through on the app's engine, and
//      keys were refused on the way (the refusal really hit);
//   2) a refusal that persists still surfaces, after exactly MLS_FRESH_DRAWS
//      draws — it is not swallowed or drawn forever;
//   3) a failing open (a message not for this key) is not drawn again.
//
// Mutant: tests/mutants/tests/mls-fresh-draws.smoke.mjs.patch — withFreshDraws
// hands the plain impl back → 1) red.
//
// Run:  npx tsx tests/mls-fresh-draws.smoke.mjs

import { makeExpect } from './mls-group-manager-harness.mjs';
import { MLS_FRESH_DRAWS } from '../src/app/lib/mls/ciphersuite-impl.ts';
import {
  groupOfThree, mlsEngine, readAfter, removeOne, send,
} from '../src/app/lib/testmode/mls-lifecycle.ts';

const t = makeExpect();
const { expect } = t;

const subtle = globalThis.crypto.subtle;
const realGenerateKey = subtle.generateKey.bind(subtle);
const realDecrypt = subtle.decrypt.bind(subtle);
let mode = 'off';
let asked = 0;
let refused = 0;
let decrypts = 0;
const fresh = (alg) => {
  const name = typeof alg === 'string' ? alg : alg?.name;
  return name === 'X25519' || name === 'Ed25519';
};
subtle.generateKey = async (alg, ...rest) => {
  if (fresh(alg) && mode !== 'off') {
    asked++;
    if (mode === 'always' || asked % 2 === 1) {
      refused++;
      throw new DOMException('The operation failed for an operation-specific reason', 'OperationError');
    }
  }
  return realGenerateKey(alg, ...rest);
};
subtle.decrypt = async (...args) => {
  decrypts++;
  return realDecrypt(...args);
};

const e = await mlsEngine();

// 1) every second fresh key refused — the run still goes through
mode = 'every-second';
let read = null;
let err = null;
try {
  const g = await groupOfThree(e, `smoke-3790-${Date.now()}`);
  const r = await removeOne(e, g);
  const text = 'nach dem Entfernen 3790';
  const msg = await send(e, r.founder, text);
  read = await readAfter(e, g.stays, r.commit, msg);
} catch (x) {
  err = `${x?.name}: ${x?.message}`;
}
expect('1) run with refused draws throws nothing', err, null);
expect('1) the remaining device reads the message', read, 'nach dem Entfernen 3790');
expect('1) keys were refused on the way', refused > 0, true);

// 2) a refusal that persists surfaces after MLS_FRESH_DRAWS draws
mode = 'always';
asked = 0;
refused = 0;
let surfaced = null;
try {
  await e.impl.hpke.generateKeyPair();
} catch (x) {
  surfaced = x?.message ?? String(x);
}
expect('2) persistent refusal surfaces', surfaced, 'The operation failed for an operation-specific reason');
expect('2) drawn exactly MLS_FRESH_DRAWS times', asked, MLS_FRESH_DRAWS);
asked = 0;
let sigSurfaced = false;
try { await e.impl.signature.keygen(); } catch { sigSurfaced = true; }
expect('2) persistent keygen refusal surfaces', sigSurfaced, true);
expect('2) keygen drawn exactly MLS_FRESH_DRAWS times', asked, MLS_FRESH_DRAWS);

// 3) open with the wrong key fails once, not drawn again
mode = 'off';
const a = await e.impl.hpke.generateKeyPair();
const b = await e.impl.hpke.generateKeyPair();
const sealed = await e.impl.hpke.seal(a.publicKey, new Uint8Array([1, 2, 3]), new Uint8Array());
decrypts = 0;
let openFailed = false;
try { await e.impl.hpke.open(b.privateKey, sealed.enc, sealed.ct, new Uint8Array()); } catch { openFailed = true; }
expect('3) open with the wrong key fails', openFailed, true);
expect('3) open is tried once', decrypts <= 1, true);

subtle.generateKey = realGenerateKey;
subtle.decrypt = realDecrypt;
if (t.failed) { console.error('mls-fresh-draws: RED'); process.exit(1); }
console.log('mls-fresh-draws: GREEN');
process.exit(0);
