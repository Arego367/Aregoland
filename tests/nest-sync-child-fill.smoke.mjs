// Smoke: the row count at a child's place on a guardian's Nest (5719;
// daemon/nest/sync-store.js `fillWanted`, card 10 10.80). The guardian reads
// nest.db: the number of rows under the child's pot would tell how much the
// child keeps. It stands at a multiple of CHILD_ROW_BUCKET; the Nest says in
// its sync answers how many filler rows are missing, a device of the child
// pushes them (nest-sync-bridge.ts) and drops them on open.
//
//   1. A fresh child's place misses a whole bucket; the pull says so (`fill`).
//   2. Rows and deletion notes under `child` both count; the carrier's do not.
//   3. Once filled, the answer of the push says 0; one row more asks for the
//      next bucket less that row.
//   4. An owner's place says nothing of fillers.
//   5. The REAL bridge (`nest-sync-bridge.ts`) and sealing (`nest-sync-seal.ts`)
//      against the REAL byte server at a child's place: a pull of the empty
//      place pushes a whole bucket of fillers; a real entry later asks for
//      the next bucket, the bridge makes it up; a pull hands the engine the
//      real entry only, never a filler; the fillers are padded like it.
//
// Mutant (tests/mutants/tests/nest-sync-child-fill.smoke.mjs.patch): the
// deletion notes are left out of the count — 2 and 3 go red.
//
// Runs as:  npx tsx tests/nest-sync-child-fill.smoke.mjs

import assert from 'node:assert';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { openNestStore } from '../daemon/nest/account-store.js';
import { openSyncStore, CHILD_POT, CHILD_ROW_BUCKET } from '../daemon/nest/sync-store.js';

let failures = 0;
async function check(name, fn) {
  try { await fn(); console.log(`ok   ${name}`); }
  catch (err) { failures++; console.log(`FAIL ${name}\n     ${err.message}`); }
}

let n = 0;
const sealed = () => { n++; return { v: 2, s: ('A'.repeat(52) + String(n).padStart(8, '0')) }; };
const at = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
const up = (id) => ({ pot: CHILD_POT, id, op: 'upsert', updatedAt: at, item: sealed() });
const dirs = [];
const fresh = () => { const d = mkdtempSync(join(tmpdir(), 'nest-sync-fill-')); dirs.push(d); return d; };

try {
  const store = openNestStore(fresh());
  const sync = openSyncStore(store.db, { child: true });

  await check('1 a fresh child\'s place misses a whole bucket', () => {
    assert.strictEqual(CHILD_ROW_BUCKET, 256);
    assert.strictEqual(sync.changesSince(0, undefined, { sealed: true }).fill, 256);
  });

  await check('2 rows and deletion notes under child count, the carrier\'s not', () => {
    const r = sync.applyChanges([
      up('a'), up('b'), up('c'),
      { pot: CHILD_POT, id: 'gone', op: 'remove', deletedAt: Date.now() - 3600_000, item: sealed() },
      { pot: 'delivery_order', id: 'd', op: 'upsert', updatedAt: at, item: { ...sealed(), carrier: { target: 't' } } },
    ], { sealedOnly: true });
    assert.strictEqual(r.applied, 5);
    assert.strictEqual(r.fill, 256 - 4);
    assert.strictEqual(sync.changesSince(0, undefined, { sealed: true }).fill, 256 - 4);
  });

  await check('3 filled it says 0; one row more asks for the next bucket', () => {
    const fillers = [];
    for (let i = 0; i < 252; i++) fillers.push(up(`f${i}`));
    assert.strictEqual(sync.applyChanges(fillers, { sealedOnly: true }).fill, 0);
    const count = store.db.prepare('SELECT COUNT(*) AS n FROM sync_items WHERE pot = ?').get(CHILD_POT).n
      + store.db.prepare('SELECT COUNT(*) AS n FROM sync_tombstones WHERE pot = ?').get(CHILD_POT).n;
    assert.strictEqual(count % CHILD_ROW_BUCKET, 0);
    assert.strictEqual(sync.applyChanges([up('new')], { sealedOnly: true }).fill, 255);
  });
  store.db.close();

  await check('4 an owner\'s place says nothing of fillers', () => {
    const st = openNestStore(fresh());
    const s = openSyncStore(st.db);
    const r = s.applyChanges([{ pot: 'c'.repeat(64), id: 'z', op: 'upsert', updatedAt: at, item: sealed() }], { sealedOnly: true });
    assert.strictEqual(r.fill, undefined);
    assert.strictEqual(s.changesSince(0, undefined, { sealed: true }).fill, undefined);
    st.db.close();
  });

  await check('5 the real bridge makes up the count and drops the fillers on open', async () => {
    const mem = {};
    globalThis.localStorage = {
      getItem: (k) => (k in mem ? mem[k] : null),
      setItem: (k, v) => { mem[k] = String(v); },
      removeItem: (k) => { delete mem[k]; },
      key: (i) => Object.keys(mem)[i] ?? null,
      get length() { return Object.keys(mem).length; },
    };
    globalThis.indexedDB = { open() { const r = {}; queueMicrotask(() => { r.error = new Error('no idb'); r.onerror?.(); }); return r; } };
    globalThis.window = { crypto: globalThis.crypto, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true };
    globalThis.CustomEvent ??= class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
    Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true });
    const SECRET = 'secret-nest-sync-child-fill-5719';
    const EUDI = 'e'.repeat(64);
    mem.aregoland_eudi_hash = EUDI;
    mem.aregoland_account_secret = SECRET;

    const dir = fresh();
    const st = openNestStore(dir);
    const s = openSyncStore(st.db, { child: true });
    const { createFsStorage } = await import('../daemon/nest/fs-storage.js');
    const { createNestStorage } = await import('../daemon/nest/nest-storage.js');
    const { startByteServer } = await import('../daemon/nest/byte-server.js');
    const { smokePort } = await import('../signaling-server/test-port.mjs');
    const nestStorage = createNestStorage({ backend: createFsStorage(dir), store: st, limitBytes: null });
    const NEST_ID = 'AC-5719-0000-0000';
    const cfg = { bytePort: await smokePort(), byteHost: '127.0.0.1', byteMaxBytes: 1 << 20, allowedOrigins: '', dataDir: join(dir, 'data') };
    const handle = startByteServer({ cfg, nestStorage, accountSecret: SECRET, store: st, syncStore: s, account: { deviceId: NEST_ID, deviceName: 'Nest' } });
    await once(handle.server, 'listening');
    try {
      const url = `http://127.0.0.1:${cfg.bytePort}`;
      const ep = { url, deviceId: NEST_ID };
      const { whenCards } = await import('../src/app/lib/core/app-core.ts');
      await whenCards();
      const { deriveNestByteMaterial, sealPiece } = await import('../src/app/lib/nest/nest-byte-crypto.ts');
      const { NestSyncBridge } = await import('../src/app/lib/nest/nest-sync-bridge.ts');
      const { sealSyncChange, FILLER_POT } = await import('../src/app/lib/nest/nest-sync-seal.ts');
      const { nestRestKeysFor } = await import('../src/app/lib/nest/nest-rest-secret.ts');
      const { nestFetch } = await import('../src/app/lib/nest/nest-auth.ts');
      const { getDeviceSync } = await import('../src/app/lib/device-sync.ts');
      const mat = await deriveNestByteMaterial(EUDI, SECRET);
      const bridge = new NestSyncBridge();
      bridge.material = mat;
      bridge.materialSecret = SECRET;
      bridge.stopped = false;
      const events = [];
      getDeviceSync().injectEvent = (e) => { events.push(e); };
      const keys = await nestRestKeysFor(url, mat, SECRET);
      const childRows = () => st.db.prepare('SELECT COUNT(*) AS n FROM sync_items WHERE pot = ?').get(CHILD_POT).n
        + st.db.prepare('SELECT COUNT(*) AS n FROM sync_tombstones WHERE pot = ?').get(CHILD_POT).n;

      // the empty place: one pull, a whole bucket of fillers
      await bridge.pullPage(ep);
      assert.strictEqual(childRows(), CHILD_ROW_BUCKET, 'filled to one bucket');
      assert.strictEqual(s.fillWanted(), 0);

      // a real entry of the child: the next bucket, made up at the next pull
      const real = await sealSyncChange(keys, { pot: 'contacts_book', id: 'c-5719', op: 'upsert', updatedAt: new Date(Date.now() - 60_000).toISOString(), item: { id: 'c-5719', name: 'Freundin-5719' } }, { child: true });
      const res = await nestFetch(`${url}/nest/sync/push`, {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream' },
        body: await sealPiece(mat.key, new TextEncoder().encode(JSON.stringify({ changes: [real] }))),
      }, mat.authToken);
      assert.strictEqual(res.status, 200);
      assert.strictEqual((await res.json()).fill, CHILD_ROW_BUCKET - 1);
      events.length = 0;
      delete mem.aregoland_nest_sync_pulled;
      await bridge.pullPage(ep);
      assert.strictEqual(childRows(), 2 * CHILD_ROW_BUCKET, 'filled to the next bucket');

      // the engine got the real entry and no filler
      const all = JSON.stringify(events);
      assert.ok(all.includes('Freundin-5719'), 'the real entry reaches the engine');
      assert.ok(!all.includes(FILLER_POT), 'no filler reaches the engine');
      const pots = events.flatMap((e) => Object.keys(e.pots ?? {}));
      assert.deepStrictEqual([...new Set(pots)], ['contacts_book']);

      // on disk one pot field, and a filler is as long as a small entry
      const lens = new Set(st.db.prepare('SELECT LENGTH(payload) AS n FROM sync_items WHERE pot = ?').all(CHILD_POT).map((r) => r.n));
      assert.strictEqual(lens.size, 1, `one row length, got ${[...lens].join(',')}`);
    } finally {
      handle.server.close();
      st.db.close();
    }
  });
} finally {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
}

console.log(failures ? `\n${failures} FAILED` : '\nall ok');
process.exit(failures ? 1 : 0);
