// Smoke: Code S bound to the Nest's key, and Code A against every anchor (2949al).
//
//   1. Daemon and app derive the same key half (`nestKeyHalf` in
//      daemon/nest/account-crypto.js and src/app/lib/nest-pairing.ts).
//   2. A 12-character Code S whose second half fits the key that answered the
//      redeem → the Nest's info; the dialog may open.
//   3. Someone registered the same first half with THEIR key → `mismatch`, and
//      nothing beyond the redeem went over the wire.
//   4. A Nest from before prints 6 characters → refused (5147), not even redeemed.
//   5. Code A is checked against ANY of the anchors that arrived: a stranger's
//      anchor first no longer makes the owner's code fail.
//
// Mutant (tests/mutants/tests/nest-code-s-binding.smoke.mjs.patch): the app
// takes a 12-character code without comparing the key half — 3 goes red.
//
// Runs as:  npx tsx tests/nest-code-s-binding.smoke.mjs

import assert from 'node:assert';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nestKeyHalf as daemonHalf, deriveDeviceIdFromJwk, buildNestRendezvousPayload } from '../daemon/nest/account-crypto.js';
import { confirmCodeAForTest } from '../daemon/nest/account-pairing.js';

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
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

const { nestKeyHalf: appHalf, redeemNestPairCodeChecked } = await import('../src/app/lib/nest-pairing.ts');

async function newKey() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const j = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const publicKeyJwk = { kty: j.kty, crv: j.crv, x: j.x, y: j.y };
  return { publicKeyJwk, deviceId: await deriveDeviceIdFromJwk(publicKeyJwk) };
}

const nest = await newKey();
const stranger = await newKey();
const S1 = 'K7P2QX';

// The server's `/code/<S1>`: whoever registered S1 last (`answering`).
let answering = nest;
const requests = [];
globalThis.fetch = async (url) => {
  requests.push(String(url));
  if (String(url) === `/code/${S1}`) {
    return new Response(JSON.stringify({ payload: buildNestRendezvousPayload(answering.deviceId, answering.publicKeyJwk), sealed: null }), { status: 200 });
  }
  return new Response('', { status: 404 });
};

let failures = 0;
async function check(name, fn) {
  requests.length = 0;
  try { await fn(); console.log(`ok   ${name}`); }
  catch (err) { failures++; console.log(`FAIL ${name}\n     ${err.message}`); }
}

const half = await daemonHalf(nest.publicKeyJwk, S1);

await check('1 daemon and app derive the same half', async () => {
  assert.match(half, /^[A-Z2-9]{6}$/);
  assert.equal(await appHalf(nest.publicKeyJwk, S1), half);
  assert.notEqual(await appHalf(nest.publicKeyJwk, 'ABCDEF'), half, 'the one-time half salts it');
});

await check('2 the right 12 characters → the Nest', async () => {
  answering = nest;
  const r = await redeemNestPairCodeChecked(`${S1.toLowerCase()} – ${half}`);
  assert.equal(r.kind, 'ok');
  assert.equal(r.info.deviceId, nest.deviceId);
});

await check('3 a foreign key behind the same first half → mismatch, nothing sent', async () => {
  answering = stranger;
  const r = await redeemNestPairCodeChecked(`${S1}${half}`);
  assert.equal(r.kind, 'mismatch');
  assert.deepEqual(requests, [`/code/${S1}`], 'only the redeem went out');
});

await check('4 a 6-character code from an older Nest is refused (5147)', async () => {
  answering = nest;
  const r = await redeemNestPairCodeChecked(S1);
  assert.equal(r.kind, 'invalid');
  assert.deepEqual(requests, [], 'not even redeemed');
});

await check('5 Code A is checked against every anchor that arrived', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'nest-code-s-'));
  try {
    const anchors = [{ codeA: 'STRNGR' }, { codeA: 'OWNER2' }];
    let chosen = null;
    const file = join(dir, 'code-a');
    const run = confirmCodeAForTest({
      expected: (typed) => { chosen = anchors.find((a) => a.codeA === typed) ?? null; return !!chosen; },
      log: () => {}, codeAFile: file, fileTimeoutMs: 4000, filePollMs: 20,
    });
    writeFileSync(file, 'owner2\n');
    assert.equal(await run, true);
    assert.equal(chosen?.codeA, 'OWNER2', 'the owner\'s anchor, not the first one');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

if (failures) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
console.log('\nnest-code-s-binding: all green');
