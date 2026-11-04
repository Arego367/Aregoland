// Smoke: proof that a Nest holds a content before the app may drop its
// original (2949f, M2).
//
// `nestProvesHeld` (src/app/lib/nest/nest-piece-client.ts) against the REAL
// byte server (`GET /nest/held/<hash>?n=<nonce>`) and against a stand-in that
// answers like someone between app and Nest on an `http://` address. Checked:
//
//   1. A held content → true; a content the Nest does not hold → false.
//   2. A stand-in that says "held" with a made-up proof → false.
//   3. A stand-in replaying a real proof for another number → false.
//   4. A Nest from before 2949f (404 on the route) → false, no throw.
//   5. 4307h, v2 for a content sealed at rest (`/nest/held/<addr>?n=&v=2`):
//      held with the sealed hash the app expects → true; another ctHash, a
//      content not held → false.
//   6. v2 against the stand-in: a made-up proof, a real v1 proof replayed, a
//      real v2 proof for another number → false.
//
// Mutant (tests/mutants/tests/nest-held-proof.smoke.mjs.patch): the app takes
// `held: true` without checking the proof (since 3835l in the core,
// `core/src/cards/cloud/nest_pieces.rs`) — 2 and 3 go red.
//
// Runs as:  npx tsx tests/nest-held-proof.smoke.mjs

import { innerRequest, innerAnswerBody } from './nest-wire.mjs';
import assert from 'node:assert';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFsStorage } from '../daemon/nest/fs-storage.js';
import { openNestStore } from '../daemon/nest/account-store.js';
import { createNestStorage } from '../daemon/nest/nest-storage.js';
import { startByteServer } from '../daemon/nest/byte-server.js';
import { deriveNestByteMaterial } from '../daemon/nest/nest-byte-crypto.js';
import { smokePort } from '../signaling-server/test-port.mjs';

const lsStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
  setItem: (k, v) => lsStore.set(k, String(v)),
  removeItem: (k) => lsStore.delete(k),
  key: (i) => [...lsStore.keys()][i] ?? null,
  get length() { return lsStore.size; },
};

// 3835l (card 10): the Nest pieces' rules run in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { nestProvesHeld } = await import('../src/app/lib/nest/nest-piece-client.ts');
const { nestRestKeys, nestRestAddress, nestRestSealObject } = await import('../src/app/lib/nest/nest-rest-crypto.ts');

const dir = mkdtempSync(join(tmpdir(), 'nest-held-proof-'));
const SECRET = 'account-secret-test-2949f-held';
const { key: rawKey, authToken } = deriveNestByteMaterial(SECRET);
const mat = {
  key: await crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']),
  authToken,
  rest: await nestRestKeys('4307abababababababababababababababababababababababababababababab'),
};
const cfg = { bytePort: 0, byteHost: '127.0.0.1', byteMaxBytes: 1024 * 1024, allowedOrigins: '', dataDir: dir };

let failures = 0;
async function check(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); }
  catch (err) { failures++; console.log(`FAIL ${name}\n     ${err.message}`); }
}

let handle = null;
let store = null;
let fake = null;
try {
  cfg.bytePort = await smokePort();
  store = openNestStore(dir);
  const nest = createNestStorage({ backend: createFsStorage(dir), store, limitBytes: null });
  handle = startByteServer({ cfg, nestStorage: nest, accountSecret: SECRET, store, account: { deviceId: 'AC-2949-F000-0000-0000-0000-0000' } });
  await once(handle.server, 'listening');
  const nestUrl = `http://127.0.0.1:${cfg.bytePort}`;

  const bytes = randomBytes(4096);
  const hash = createHash('sha256').update(bytes).digest('hex');
  const accepted = await nest.accept(hash, 'documents', bytes, { name: 'a.bin', mime: 'application/octet-stream' });
  assert.ok(accepted.ok);
  const other = createHash('sha256').update('not here').digest('hex');

  // A stand-in: `mode` decides what it answers.
  let mode = 'made-up';
  let realProof = null;
  fake = createServer(async (req, res) => {
    if (mode === 'old') { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end('{"ok":false,"error":"not_found"}'); return; }
    const proof = mode === 'replay' ? realProof : 'ab'.repeat(32);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, held: true, proof }));
  });
  fake.listen(0, '127.0.0.1');
  await once(fake, 'listening');
  const fakeUrl = `http://127.0.0.1:${fake.address().port}`;

  await check('1 held → true, not held → false', async () => {
    assert.equal(await nestProvesHeld(nestUrl, mat, hash), true);
    assert.equal(await nestProvesHeld(nestUrl, mat, other), false);
  });

  await check('2 a made-up proof → false', async () => {
    mode = 'made-up';
    assert.equal(await nestProvesHeld(fakeUrl, mat, hash), false);
  });

  await check('3 a real proof for another number → false', async () => {
    // Catch one real answer off the wire, then serve it for the next question.
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      const res = await realFetch(url, init);
      // 4308: the question and its answer may cross inside the sealed envelope.
      if (innerRequest(url, init, authToken).url.includes('/nest/held/')) {
        const body = JSON.parse((await innerAnswerBody(url, res, authToken)).toString('utf8'));
        realProof = body.proof;
      }
      return res;
    };
    try { assert.equal(await nestProvesHeld(nestUrl, mat, hash), true); }
    finally { globalThis.fetch = realFetch; }
    assert.ok(realProof);
    mode = 'replay';
    assert.equal(await nestProvesHeld(fakeUrl, mat, hash), false);
  });

  await check('4 a Nest from before 2949f → false', async () => {
    mode = 'old';
    assert.equal(await nestProvesHeld(fakeUrl, mat, hash), false);
  });
  // ── 4307h: v2 ────────────────────────────────────────────────────────────
  const sealedBytes = randomBytes(3000);
  const sealedHash = createHash('sha256').update(sealedBytes).digest('hex');
  const { sealed, ctHash } = await nestRestSealObject(mat.rest, sealedHash, sealedBytes);
  const addr = await nestRestAddress(mat.rest, sealedHash);
  assert.ok((await nest.acceptRest(addr, Buffer.from(sealed), { ctHash })).ok);

  await check('5 v2: held with the expected ctHash → true; another ctHash or not held → false', async () => {
    assert.equal(await nestProvesHeld(nestUrl, mat, sealedHash, ctHash), true);
    assert.equal(await nestProvesHeld(nestUrl, mat, sealedHash, createHash('sha256').update('other').digest('hex')), false);
    assert.equal(await nestProvesHeld(nestUrl, mat, other, ctHash), false);
    // The plain v1 question about the sealed content: nothing under its plain hash.
    assert.equal(await nestProvesHeld(nestUrl, mat, sealedHash), false);
  });

  await check('6 v2 against a stand-in: made up, v1 replayed, v2 for another number → false', async () => {
    mode = 'made-up';
    assert.equal(await nestProvesHeld(fakeUrl, mat, sealedHash, ctHash), false);
    mode = 'replay'; // realProof is the v1 proof from 3
    assert.equal(await nestProvesHeld(fakeUrl, mat, sealedHash, ctHash), false);
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
      const res = await realFetch(url, init);
      if (innerRequest(url, init, authToken).url.includes('/nest/held/')) {
        realProof = JSON.parse((await innerAnswerBody(url, res, authToken)).toString('utf8')).proof;
      }
      return res;
    };
    try { assert.equal(await nestProvesHeld(nestUrl, mat, sealedHash, ctHash), true); }
    finally { globalThis.fetch = realFetch; }
    assert.equal(await nestProvesHeld(fakeUrl, mat, sealedHash, ctHash), false);
  });
} finally {
  handle?.close();
  store?.close();
  fake?.close();
  rmSync(dir, { recursive: true, force: true });
}

if (failures) {
  console.log(`\n${failures} failed`);
  process.exit(1);
}
console.log('\nnest-held-proof: all green');
