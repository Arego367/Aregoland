// Smoke: the finish poll of a Nest upload (3835z, card 10).
//
// A finish the Nest cannot settle within its wait answers 202; the app then
// asks the upload's state, and the real Nest answers that with 200 and
// `state: "verifying"` until the fingerprint is checked (`daemon/nest/
// nest-uploads.js`). The app must keep polling through those answers — before
// 3835z it stopped at the first one and reported the upload as broken off.
// A stand-in Nest verifies for two polls, then:
//
//   1. says done           → ok, with the upload id;
//   2. says hash_mismatch  → rejected;
//   3. forgets the upload  → interrupted, the id dropped;
//   4. the app stops while it waits → interrupted, the id kept.
//
// Mutant (tests/mutants/tests/nest-verify-poll.smoke.mjs.patch): the old loop
// condition (poll while the status is 202) — 1, 2 and 4 go red.
//
// Runs as:  npx tsx tests/nest-verify-poll.smoke.mjs

import assert from 'node:assert';
import { createHash } from 'node:crypto';

const lsStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
  setItem: (k, v) => lsStore.set(k, String(v)),
  removeItem: (k) => lsStore.delete(k),
  key: (i) => [...lsStore.keys()][i] ?? null,
  get length() { return lsStore.size; },
};
// The upload's rules run in the core's cards module (card 0.134.5).
await (await import('../src/app/lib/core/app-core.ts')).whenCards();
const { uploadToNest } = await import('../src/app/lib/nest/nest-piece-client.ts');
const { deriveNestByteMaterial } = await import('../src/app/lib/nest/nest-byte-crypto.ts');
const { sealedDoor } = await import('../scripts/native-shared/vectors/nest-sealed-door.ts');

const { nestRestKeys, nestRestSealObject } = await import('../src/app/lib/nest/nest-rest-crypto.ts');
// 4307h: with the at-rest keys; the stand-in takes the sealed object (4 + 16 bytes).
const mat = { ...(await deriveNestByteMaterial('eudi-hash-3835z', 'account-secret-3835z-0123456789')), rest: await nestRestKeys('4307abababababababababababababababababababababababababababababab') };
const bytes = new Uint8Array([1, 2, 3, 4]);
const hash = createHash('sha256').update(bytes).digest('hex');
const job = { hash, area: 'videos', name: 'v.mp4', mime: 'video/mp4', blob: new Blob([bytes]) };
const { ctHash } = await nestRestSealObject(mat.rest, hash, bytes);
const NEST = 'http://nest-verify-poll.test:7443';

/** A stand-in Nest: open, take the piece, 202 on finish, `verifying` twice, then `last`. */
function standIn(last) {
  const polls = [];
  // 5130: every Nest request goes sealed — the stand-in sits behind the Nest's door.
  globalThis.fetch = sealedDoor(() => mat.authToken, async (url, init) => {
    const path = new URL(String(url)).pathname;
    const json = (status, body) => new Response(JSON.stringify(body), { status });
    if (path === '/nest/health') return json(200, { ok: true, sig: 1, rest: 1 });
    if (path === '/nest/upload' && init?.method === 'POST') return json(200, { id: 'up-z', state: 'open', pieceBytes: 20, pieces: 1, have: '' });
    if (path === '/nest/upload/up-z/0') return json(200, { ok: true });
    if (path === '/nest/upload/up-z/finish') return json(202, { ok: true, state: 'verifying', id: 'up-z' });
    if (path === '/nest/upload/up-z') {
      polls.push(path);
      if (polls.length <= 2) return json(200, { ok: true, id: 'up-z', state: 'verifying' });
      return last();
    }
    return json(599, {});
  });
  return polls;
}
const json = (status, body) => () => new Response(JSON.stringify(body), { status });

let polls = standIn(json(200, { ok: true, id: 'up-z', state: 'done' }));
let out = await uploadToNest(NEST, mat, job);
assert.deepStrictEqual(out, { kind: 'ok', uploadId: 'up-z', ctHash }, `verifying twice, then done → ok (${JSON.stringify(out)})`);
assert.strictEqual(polls.length, 3, 'polled through both „verifying" answers');
console.log('  ok  1. verifying, verifying, done → ok with the upload id');

standIn(json(200, { ok: false, id: 'up-z', state: 'failed', error: 'hash_mismatch' }));
out = await uploadToNest(NEST, mat, job);
assert.deepStrictEqual(out, { kind: 'rejected' }, `then hash_mismatch → rejected (${JSON.stringify(out)})`);
console.log('  ok  2. verifying, verifying, hash_mismatch → rejected');

standIn(json(404, { ok: false }));
out = await uploadToNest(NEST, mat, job);
assert.deepStrictEqual(out, { kind: 'interrupted', uploadId: null, why: 'verify=404' }, `then gone → interrupted without id (${JSON.stringify(out)})`);
console.log('  ok  3. verifying, verifying, gone → interrupted, id dropped');

polls = standIn(json(200, { ok: true, id: 'up-z', state: 'done' }));
let asked = 0;
out = await uploadToNest(NEST, mat, job, { mayContinue: () => ++asked < 3 });
assert.deepStrictEqual(out, { kind: 'interrupted', uploadId: 'up-z', why: 'paused' }, `stopped while verifying → interrupted with id (${JSON.stringify(out)})`);
console.log('  ok  4. the app stops while the Nest verifies → interrupted, id kept');

console.log('nest-verify-poll: ALL PASS');
