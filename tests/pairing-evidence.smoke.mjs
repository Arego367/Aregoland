// Why a frame may change lasting state: the server's attestation and the
// evidence of a pairing (task 1859).
//
// THE FINDING (1298 step C, 1301q). A stranger entered himself as a MUTUAL
// contact of an adult — pair room included — by relaying `sym_pairing` or
// `contact_reverse {family:true}` into her inbox, and wrote a child's profile
// the same way. The receiving app could not tell a relayed frame from one the
// server built, and a pairing carried nothing that showed the sender had
// redeemed a code of hers.
//
// Two building blocks answer that, and this run measures both against the REAL
// modules with REAL WebCrypto — no browser, no network:
//
//  1  `server-frame-proof`: the server's `attestFrame` (signaling-server) and the
//     app's `isServerFrame` are computed against each other. Only the exact
//     text under the connection's own key verifies; a relayed frame, a forged
//     field, a changed byte, a foreign key and a field that is not at the very
//     end do not.
//  2  `pairing-offers`: a proof over a secret of MY code connects the sender it
//     names, towards me, once per secret; a request I sent connects exactly
//     that target; everything else — no proof, a wrong or rebound proof, an
//     expired secret — is `none`.
//
// WHAT IT DOES NOT COVER: the wiring — that the inbox listener passes
// `serverFrame` only after `isServerFrame`, and that the pairing branch follows
// `judgePairing`. `tests/inbox-sender-proof.smoke.mjs` holds the gate; the live
// server side is `signaling-server/server-frame-proof.smoke.mjs`; the whole
// path is the tester's (1859b).
//
// Run: npx tsx tests/pairing-evidence.smoke.mjs

let store = {};
globalThis.localStorage = {
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; },
  clear: () => { store = {}; },
  key: (i) => Object.keys(store)[i] ?? null,
  get length() { return Object.keys(store).length; },
};

const { attestFrame } = await import('../signaling-server/server-frame-proof.js');
const { createFrameKey, importFrameKey, isServerFrame, splitServerFrame } = await import('../src/app/lib/server-frame-proof.ts');
const offers = await import('../src/app/lib/pairing-offers.ts');

let red = 0; const fallen = [];
function hold(name, ok, says) {
  if (ok) { console.log(`  ok   ${name}`); return; }
  red++; fallen.push(name);
  console.error(`  MISSING ${name}: ${says}`);
}

// ── 1: server attestation ────────────────────────────────────────────────
const keyHex = createFrameKey();
const otherHex = createFrameKey();
const key = importFrameKey(keyHex);
const frame = JSON.stringify({ type: 'sym_pairing', payload: 'eyJ2IjoxfQ==', request_allowed: true });
const attested = attestFrame(keyHex, frame);

hold('1a the stage stands: the key has 64 hex digits and the field was appended',
  /^[0-9a-f]{64}$/.test(keyHex) && attested !== frame && splitServerFrame(attested)?.body === frame,
  'without an appended field every "does not verify" below would be trivially true');
hold('1b the server\'s text verifies under the connection\'s key', await isServerFrame(attested, key) === true,
  'the app does not accept what the server attested — the gate would lock out its own app');
hold('1c a relayed frame without the field does not verify', await isServerFrame(frame, key) === false,
  'a frame anybody can relay counts as the server\'s word');
hold('1d a forged field does not verify',
  await isServerFrame(`${frame.slice(0, -1)},"srv":"${'ab'.repeat(32)}"}`, key) === false,
  'a made-up MAC was accepted');
hold('1e one changed byte does not verify',
  await isServerFrame(attested.replace('"request_allowed":true', '"request_allowed":tru3'), key) === false,
  'the MAC does not cover the body');
hold('1f another connection\'s key does not verify', await isServerFrame(attested, importFrameKey(otherHex)) === false,
  'a frame attested for one connection is valid on another');
// 1g: keys appended AFTER the field (a duplicate `type` would win in JSON.parse)
// must not verify. What holds it is the `"}` right behind the MAC; the `$` in
// the pattern is a second anchor for the same thing — removing it alone keeps
// this hold green, and that is correct, not a blind spot.
hold('1g the field must be the very end',
  await isServerFrame(`${attested.slice(0, -1)},"x":1}`, key) === false,
  'text appended after the field still verifies');
hold('1h without a key nothing verifies', await isServerFrame(attested, null) === false,
  'a connection that never sent a key trusts attested-looking frames');
hold('1i no key or no object text: the server leaves the text alone',
  attestFrame(null, frame) === frame && attestFrame('zz', frame) === frame && attestFrame(keyHex, '[1]') === '[1]',
  'the server appends a field it cannot compute properly');

// ── 2: pairing evidence ──────────────────────────────────────────────────
const ME = 'AC-00-00-00-00-00-01';
const REDEEMER = 'AC-00-00-00-00-00-02';
const STRANGER = 'AC-00-00-00-00-00-03';
const ASKED = 'AC-00-00-00-00-00-04';
const now = Date.now();

const secret = offers.mintIssuedPairingKey(now);
const proof = await offers.pairingProof(secret, REDEEMER, ME);
hold('2a the stage stands: a secret was stored and the proof is 64 hex digits',
  /^[0-9a-f]{64}$/.test(secret) && /^[0-9a-f]{64}$/.test(proof),
  'nothing to measure against');
hold('2b no proof, not asked → none', await offers.judgePairing(STRANGER, ME, undefined, now) === 'none',
  'a pairing without any evidence connects');
hold('2c garbage proof → none', await offers.judgePairing(STRANGER, ME, 'x'.repeat(64), now) === 'none',
  'a malformed proof connects');
hold('2d a stranger replaying the redeemer\'s proof → none', await offers.judgePairing(STRANGER, ME, proof, now) === 'none',
  'the proof is not bound to the sender it names');
hold('2e a proof towards another target → none',
  await offers.judgePairing(REDEEMER, ME, await offers.pairingProof(secret, REDEEMER, STRANGER), now) === 'none',
  'the proof is not bound to its target');
hold('2f the redeemer\'s proof → code', await offers.judgePairing(REDEEMER, ME, proof, now) === 'code',
  'a real redemption does not connect — the QR scan would no longer connect');
hold('2g the same proof again (a retry) → code', await offers.judgePairing(REDEEMER, ME, proof, now + 1000) === 'code',
  'a retry of the same pairing is refused');
hold('2h the secret, once used, proves nobody else',
  await offers.judgePairing(STRANGER, ME, await offers.pairingProof(secret, STRANGER, ME), now) === 'none',
  'one code connects two people');
hold('2i an expired secret → none',
  await offers.judgePairing(REDEEMER, ME, proof, now + offers.PAIRING_EVIDENCE_MS + 1) === 'none',
  'evidence is kept forever');

offers.noteAskedContact(ASKED, now);
hold('2j asked exactly this sender → asked', await offers.judgePairing(ASKED, ME, undefined, now) === 'asked',
  'the answer to my own request does not connect');
hold('2k asked someone else → none for the stranger', await offers.judgePairing(STRANGER, ME, undefined, now) === 'none',
  'having asked anybody opens the door for everybody');

offers.rememberRedeemedPairingKey(ME, secret, now);
offers.rememberRedeemedPairingKey(STRANGER, 'not-a-secret', now);
hold('2l the redeemer finds the issuer\'s secret again, and only a well-formed one is kept',
  offers.redeemedPairingKeyFor(ME, now) === secret && offers.redeemedPairingKeyFor(STRANGER, now) === null,
  'the redeemer cannot prove anything on a retry, or keeps junk');

console.log();
if (red) {
  console.error(`✗ pairing-evidence: ${red} hold(s) broken: ${fallen.join(', ')}`);
  process.exit(1);
}
console.log('✓ pairing-evidence: server attestation and pairing evidence hold.');
