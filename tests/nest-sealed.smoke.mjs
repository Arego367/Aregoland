// Smoke: every request to a Nest that seals goes inside one sealed envelope
// (4308, card 10 „Sealed requests").
//
// A Nest at home is reached over plain http. Driven: the REAL `nestFetch`
// (`src/app/lib/nest/nest-auth.ts`) and the REAL piece client against the REAL
// byte server (`POST /nest/sealed`, `daemon/nest/byte-server.js`). Everything
// the app puts on the wire is recorded and searched. Held here:
//
//   1. health says `seal: 1`; afterwards only `/nest/health` and
//      `/nest/sealed` cross the wire — no route, no hash, no signature line,
//      and neither the request nor the answer carries the Nest's name
//   2. the answer inside is the route's own (status, JSON, headers)
//   3. a piece upload and its download work through the envelope, and the
//      content's hash never shows on the wire
//   4. the sealing Nest is remembered: a later health without `seal` is not
//      even asked, the next request goes sealed again
//   4b. first contact (5130): nothing remembered and a health without `seal`
//      or `sig` (an impostor's answer) — the request still goes sealed
//   5. an envelope sealed with another key → a clear 401 `unauthorized`
//      (the hand-over's signal), the route never runs
//   6. an envelope that names `/nest/sealed` itself or a path outside
//      `/nest/` → 400
//
// Mutant (tests/mutants/tests/nest-sealed.smoke.mjs.patch): the app sends
// plain although the core says the Nest seals — 1 goes red.
//
// Runs as:  npx tsx tests/nest-sealed.smoke.mjs

import assert from 'node:assert';
import { once } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createFsStorage } from '../daemon/nest/fs-storage.js';
import { openNestStore } from '../daemon/nest/account-store.js';
import { createNestStorage } from '../daemon/nest/nest-storage.js';
import { startByteServer } from '../daemon/nest/byte-server.js';
import { deriveNestByteMaterial, sealedKey, sealEnvelope } from '../daemon/nest/nest-byte-crypto.js';
import { smokePort } from '../signaling-server/test-port.mjs';

const lsStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
  setItem: (k, v) => lsStore.set(k, String(v)),
  removeItem: (k) => lsStore.delete(k),
  clear: () => lsStore.clear(),
  key: (i) => [...lsStore.keys()][i] ?? null,
  get length() { return lsStore.size; },
};

await (await import('../src/app/lib/core/app-core.ts')).whenCards();
const { nestFetch, nestSeals } = await import('../src/app/lib/nest/nest-auth.ts');
const { uploadToNest, downloadFromNest, nestProvesHeld } = await import('../src/app/lib/nest/nest-piece-client.ts');

const dir = mkdtempSync(join(tmpdir(), 'nest-sealed-'));
const SECRET = 'account-secret-test-4308-sealed';
const NAME = 'Keller-Nest-4308';
const { key: rawKey, authToken } = deriveNestByteMaterial(SECRET);
const { nestRestKeys, nestRestAddress } = await import('../src/app/lib/nest/nest-rest-crypto.ts');
// 4307h: with the at-rest keys — the content is sealed before it leaves.
const mat = { key: new Uint8Array(rawKey), authToken, rest: await nestRestKeys('4307abababababababababababababababababababababababababababababab') };
const cfg = { bytePort: 0, byteHost: '127.0.0.1', byteMaxBytes: 4 * 1024 * 1024, allowedOrigins: '', dataDir: dir };

let failures = 0;
async function check(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); }
  catch (err) { failures++; console.log(`FAIL ${name}\n     ${err.message}`); }
}

// The wire: every request the app sends, with its body and the answer's bytes.
const wire = [];
let healthOverride = null;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  if (u.pathname === '/nest/health' && healthOverride) {
    wire.push({ path: u.pathname + u.search, headers: {}, body: Buffer.alloc(0), answer: Buffer.alloc(0) });
    return new Response(healthOverride, { status: 200 });
  }
  const headers = {};
  new Headers(init.headers).forEach((v, k) => { headers[k] = v; });
  const body = init.body == null ? Buffer.alloc(0)
    : typeof init.body === 'string' ? Buffer.from(init.body)
      : init.body instanceof Blob ? Buffer.from(await init.body.arrayBuffer())
        : Buffer.from(init.body.buffer ?? init.body, init.body.byteOffset ?? 0, init.body.byteLength);
  const res = await realFetch(url, { ...init, body: init.body instanceof Blob ? body : init.body });
  const answer = Buffer.from(await res.clone().arrayBuffer());
  wire.push({ path: u.pathname + u.search, headers, body, answer });
  return res;
};
const seenOnWire = (needle) => wire.some((w) => w.path.includes(needle) || JSON.stringify(w.headers).includes(needle)
  || w.body.includes(Buffer.from(needle)) || w.answer.includes(Buffer.from(needle)));

let handle = null;
let store = null;
try {
  cfg.bytePort = await smokePort();
  store = openNestStore(dir);
  store.set('device_name', NAME);
  const nest = createNestStorage({ backend: createFsStorage(dir), store, limitBytes: null });
  handle = startByteServer({ cfg, nestStorage: nest, accountSecret: SECRET, store, account: { deviceId: 'AC-4308-0000-0000-0000-0000-0000' } });
  await once(handle.server, 'listening');
  const url = `http://127.0.0.1:${cfg.bytePort}`;

  await check('1+2. settings through the envelope: only health and /nest/sealed on the wire, the answer the route\'s own', async () => {
    const health = await (await realFetch(`${url}/nest/health`)).json();
    assert.strictEqual(health.seal, 1, 'health says seal: 1');
    wire.length = 0;
    const res = await nestFetch(`${url}/nest/settings`, { method: 'GET' }, authToken);
    assert.strictEqual(res.status, 200);
    const body = await res.json();
    assert.strictEqual(body.deviceName, NAME, 'the route answered inside');
    assert.ok(await nestSeals(url), 'the core remembers the Nest as sealing');
    assert.deepStrictEqual(wire.map((w) => w.path), ['/nest/health', '/nest/sealed']);
    assert.ok(!wire.some((w) => w.headers.authorization), 'no Authorization line on the wire');
    assert.ok(!seenOnWire(NAME), 'the Nest\'s name crosses nowhere readable');
    assert.ok(!seenOnWire('/nest/settings'), 'the route crosses nowhere readable');
  });

  await check('3. pieces up and down through the envelope; the hash never shows', async () => {
    wire.length = 0;
    const file = randomBytes(300 * 1024);
    const hash = createHash('sha256').update(file).digest('hex');
    const up = await uploadToNest(url, mat, { hash, area: 'documents', name: 'geheim-4308.pdf', mime: 'application/pdf', blob: new Blob([file]) });
    assert.strictEqual(up.kind, 'ok', `upload: ${JSON.stringify(up)}`);
    const addr = await nestRestAddress(mat.rest, hash);
    assert.ok(nest.restObject(addr), 'the Nest holds it (sealed at rest, under its address)');
    assert.strictEqual(await nestProvesHeld(url, mat, hash, up.ctHash), true, 'the held proof v2 works sealed');
    const back = await downloadFromNest(url, mat, hash, { mime: 'application/pdf' });
    assert.ok(back, 'download');
    assert.ok(Buffer.from(await back.arrayBuffer()).equals(file), 'the same bytes come back');
    assert.ok(wire.length >= 3 && wire.every((w) => w.path === '/nest/sealed'), `only envelopes: ${wire.map((w) => w.path).join(', ')}`);
    assert.ok(!seenOnWire(hash), 'the hash crosses nowhere readable');
    assert.ok(!seenOnWire(addr), 'nor the address');
    assert.ok(!seenOnWire('geheim-4308'), 'the name crosses nowhere readable');
  });

  await check('4. remembered: a later health without seal is not asked, the request goes sealed', async () => {
    healthOverride = '{"ok":true,"sig":1}';
    wire.length = 0;
    const res = await nestFetch(`${url}/nest/settings`, { method: 'GET' }, authToken);
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(wire.map((w) => w.path), ['/nest/sealed']);
    healthOverride = null;
  });

  await check('4b. first contact (5130): a health without seal or sig — whoever answers it — still gets only the envelope', async () => {
    lsStore.clear(); // a new device / a new address: nothing remembered
    healthOverride = '{"ok":true}';
    wire.length = 0;
    const res = await nestFetch(`${url}/nest/settings`, { method: 'GET' }, authToken);
    assert.strictEqual(res.status, 200);
    assert.deepStrictEqual(wire.map((w) => w.path), ['/nest/health', '/nest/sealed']);
    assert.ok(!wire.some((w) => w.headers.authorization), 'no Authorization line on the wire');
    assert.ok(!seenOnWire(NAME) && !seenOnWire('/nest/settings'), 'route and answer cross nowhere readable');
    healthOverride = null;
  });

  await check('5. an envelope under another key → clear 401 unauthorized, the route never runs', async () => {
    store.set('device_name', NAME);
    const bad = sealEnvelope(sealedKey('not-the-token'), { v: 1, id: 'abcdefgh1234', method: 'PUT', path: '/nest/settings', headers: {} }, Buffer.from('x'));
    const res = await realFetch(`${url}/nest/sealed`, { method: 'POST', body: bad });
    assert.strictEqual(res.status, 401);
    assert.strictEqual((await res.json()).error, 'unauthorized');
    assert.strictEqual(store.get('device_name'), NAME, 'nothing changed');
  });

  await check('6. an envelope naming the door itself or a path outside /nest/ → 400', async () => {
    for (const path of ['/nest/sealed', '/etc/passwd', 'nest/settings']) {
      const env = sealEnvelope(sealedKey(authToken), { v: 1, id: 'abcdefgh1234', method: 'GET', path, headers: {} });
      const res = await realFetch(`${url}/nest/sealed`, { method: 'POST', body: env });
      assert.strictEqual(res.status, 400, path);
    }
  });
} finally {
  globalThis.fetch = realFetch;
  try { handle?.close(); } catch {}
  try { store?.close?.(); } catch {}
  rmSync(dir, { recursive: true, force: true });
}

if (failures) { console.log(`\n${failures} red`); process.exit(1); }
console.log('\nall green');
process.exit(0);
