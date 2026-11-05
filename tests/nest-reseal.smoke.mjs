// Smoke: a Nest that holds plaintext from before 4307h is resealed by the
// account's devices to zero plaintext (4307i; card 10 „Nest — content sealed
// at rest", „Resealing").
//
// Driven: the REAL byte transport (`nest-byte-transport.ts` `resealRound`)
// against the REAL byte server on a temp folder, laid in the OLD form —
// plain object rows with name and type, plain bytes under the plain hash,
// and plain folder lists, one of them „Nur im Nest" (its file lies only on
// the Nest):
//
//   1. the Nest names what is still plain (`legacyLeft`);
//   2. while another device holds the lease, this one moves nothing;
//   3. a round moves every content — except one whose held proof v2 does
//      not come back: that one stays plain, untouched (nothing goes before
//      its sealed copy is proven);
//   4. the next round moves it too; then nothing plain is left and the
//      plain routes answer 410 for good;
//   5. everything reads back from the sealed copies — the photo with its
//      name, the folder files under their paths in their folders;
//   6. no name, path, folder name, plain hash or 64-byte run of any
//      plaintext lies anywhere under the Nest's folder (nest.db, WAL, the
//      object files) — the plain files were overwritten and unlinked.
//
// Mutant (tests/mutants/tests/nest-reseal.smoke.mjs.patch): the plain copy
// goes without waiting for the held proof — 3 goes red.
//
// Run:  npx tsx tests/nest-reseal.smoke.mjs

import assert from 'node:assert';
import { once } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`  ok  ${name}`); }
  catch (err) { failed++; console.log(`  RED ${name}: ${err?.stack ?? err}`); }
}

// ── Browser globals ──────────────────────────────────────────────────────────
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
const SECRET = 'secret-nest-reseal-4307i';
mem.aregoland_eudi_hash = 'f'.repeat(64);
mem.aregoland_account_secret = SECRET;

// ── The Nest, laid in the old form ──────────────────────────────────────────
const { createFsStorage } = await import('../daemon/nest/fs-storage.js');
const { openNestStore } = await import('../daemon/nest/account-store.js');
const { createNestStorage } = await import('../daemon/nest/nest-storage.js');
const { createFolderStore } = await import('../daemon/nest/folder-store.js');
const { startByteServer } = await import('../daemon/nest/byte-server.js');
const { smokePort } = await import('../signaling-server/test-port.mjs');
const dir = mkdtempSync(join(tmpdir(), 'nest-reseal-'));
const store = openNestStore(dir);
const backend = createFsStorage(dir);
const nestStorage = createNestStorage({ backend, store, limitBytes: null });
const plainFolders = createFolderStore(store.db);
const sha = (b) => createHash('sha256').update(b).digest('hex');
const jpeg = (n) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(n - 4)]);

const PHOTO = { name: 'Geburtstag-Oma-4307i.jpg', mime: 'image/jpeg', bytes: jpeg(1.5 * 1024 * 1024) };
const ONLY_NEST = { folder: 'alt-ordner-nur-im-nest', folderName: 'Urlaub-Kreta-4307i', device: 'PC-von-Aras-4307i', path: 'Kreta/2025/Hafen-4307i.jpg', bytes: jpeg(1.2 * 1024 * 1024) };
const BOTH = { folder: 'alt-ordner-dokumente', folderName: 'Vertraege-4307i', device: 'PC-von-Aras-4307i', path: 'Miete/Vertrag-4307i.pdf', name: 'Vertrag-4307i.pdf', mime: 'application/pdf', bytes: Buffer.concat([Buffer.from('%PDF-1.7 Mietvertrag 4307i '), randomBytes(300_000)]) };
const SLOW = { name: 'Zeugnis-4307i.pdf', mime: 'application/pdf', bytes: Buffer.concat([Buffer.from('%PDF-1.7 Zeugnis 4307i '), randomBytes(200_000)]) };
for (const x of [PHOTO, ONLY_NEST, BOTH, SLOW]) x.hash = sha(x.bytes);

await nestStorage.accept(PHOTO.hash, 'photos', PHOTO.bytes, { name: PHOTO.name, mime: PHOTO.mime });
await nestStorage.accept(SLOW.hash, 'documents', SLOW.bytes, { name: SLOW.name, mime: SLOW.mime });
// 4307s: a row from before 843 without a content hash — never listed, never
// retrievable, no device can reseal it; its bytes lie under its key in plain.
const HASHLESS = { key: 'alt-843-schluessel-4307s', name: 'Kontoauszug-4307s.pdf', bytes: Buffer.concat([Buffer.from('%PDF-1.4 Kontoauszug 4307s '), randomBytes(50_000)]) };
await backend.putBytes(HASHLESS.key, HASHLESS.bytes);
store.upsertObject({ key: HASHLESS.key, area: 'documents', sizeBytes: HASHLESS.bytes.length, contentHash: null, name: HASHLESS.name, mime: 'application/pdf' });
// „Nur im Nest": the file lies only here, as a plain folder file.
await nestStorage.accept(ONLY_NEST.hash, 'folders', ONLY_NEST.bytes, {});
plainFolders.change(ONLY_NEST.folder, { name: ONLY_NEST.folderName, device: ONLY_NEST.device, put: [{ path: ONLY_NEST.path, hash: ONLY_NEST.hash, size: ONLY_NEST.bytes.length, mtime: 11 }] }, () => true);
// One content both kept on its own and as a folder file (one plain row per
// content in the old form — the folder entry names the same bytes).
await nestStorage.accept(BOTH.hash, 'documents', BOTH.bytes, { name: BOTH.name, mime: BOTH.mime });
plainFolders.change(BOTH.folder, { name: BOTH.folderName, device: BOTH.device, put: [{ path: BOTH.path, hash: BOTH.hash, size: BOTH.bytes.length, mtime: 22 }] }, () => true);

const cfg = { bytePort: await smokePort(), byteHost: '127.0.0.1', byteMaxBytes: 1 << 20, allowedOrigins: '', dataDir: join(dir, 'data') };
const handle = startByteServer({ cfg, nestStorage, accountSecret: SECRET, store, account: { deviceId: 'AC-4307-I000', deviceName: 'Nest' } });
await once(handle.server, 'listening');
const url = `http://127.0.0.1:${cfg.bytePort}`;

const { whenCards } = await import('../src/app/lib/core/app-core.ts');
await whenCards();
const { getNestByteTransport } = await import('../src/app/lib/nest/nest-byte-transport.ts');
const { nestRestAddress } = await import('../src/app/lib/nest/nest-rest-crypto.ts');
const { nestFetch } = await import('../src/app/lib/nest/nest-auth.ts');
const t = getNestByteTransport();
t.setEndpoints([{ url, deviceId: 'AC-4307-I000' }]);
t.ownDeviceId = 'device-a';
t.stopped = false; // as after start(): a round runs only on a running transport

function nestFiles() {
  const out = [];
  const walk = (d) => { for (const n of readdirSync(d)) { const p = join(d, n); if (statSync(p).isDirectory()) walk(p); else out.push({ path: p, bytes: readFileSync(p) }); } };
  walk(dir);
  return out;
}

try {
  await check('1 the Nest names what is still plain', async () => {
    const s = await t.fetchNestSettings(url);
    assert.strictEqual(s?.rest, 1);
    assert.strictEqual(s.legacyLeft.contents, 4, JSON.stringify(s.legacyLeft));
    assert.strictEqual(s.legacyLeft.folders, 2);
  });

  await check('2 while another device holds the lease, this one moves nothing', async () => {
    store.takeLegacyLease('device-b', 60_000);
    const r = await t.resealRound(url);
    assert.strictEqual(r.lease, false);
    assert.strictEqual(store.legacyCounts().contents, 4);
    store.takeLegacyLease('device-b', 0);
  });

  const mat = await t.matFor(url);
  const slowAddr = await nestRestAddress(mat.rest, SLOW.hash);

  await check('3 a round moves all but the one whose held proof does not come back — that one stays plain', async () => {
    const real = nestStorage.restHeldIntact.bind(nestStorage);
    nestStorage.restHeldIntact = async (a) => (a === slowAddr ? false : real(a));
    try {
      const r = await t.resealRound(url);
      assert.strictEqual(r.moved, 3, JSON.stringify(r));
      assert.strictEqual(r.failed, 1, JSON.stringify(r));
    } finally {
      nestStorage.restHeldIntact = real;
    }
    assert.ok(store.hasHash(SLOW.hash), 'the unproven content keeps its plain row');
    assert.ok(await nestStorage.heldIntact(SLOW.hash), 'and its plain bytes');
    for (const x of [PHOTO, ONLY_NEST, BOTH]) assert.ok(!store.hasHash(x.hash), `plain row of ${x.name ?? x.path} gone`);
    assert.deepStrictEqual(plainFolders.entries(ONLY_NEST.folder), [], 'the plain folder list is empty');
    assert.strictEqual(store.legacyClosed(), false);
  });

  await check('4 the next round moves it too; nothing plain is left and the plain routes are closed', async () => {
    const r = await t.resealRound(url);
    assert.strictEqual(r.moved, 1, JSON.stringify(r));
    assert.strictEqual(r.left, 0);
    assert.deepStrictEqual(store.legacyCounts(), { objects: 0, rows: 0, hashless: 0, files: 0, folders: 0, contents: 0 });
    assert.ok(!(await backend.existsBytes(HASHLESS.key)), 'the row without a hash went too, its bytes with it (4307s)');
    assert.strictEqual(store.legacyClosed(), true);
    const s = await t.fetchNestSettings(url);
    assert.strictEqual(s.legacyLeft.contents, 0);
    const plainRead = await nestFetch(`${url}/nest/object/${PHOTO.hash}`, {}, mat.authToken);
    assert.strictEqual(plainRead.status, 410);
    const plainHeld = await nestFetch(`${url}/nest/held/${PHOTO.hash}?n=0123456789abcdef0123`, {}, mat.authToken);
    assert.strictEqual(plainHeld.status, 410);
    const again = await t.resealRound(url);
    assert.strictEqual(again.lease, false, 'no lease once closed');
  });

  await check('5 everything reads back from the sealed copies', async () => {
    const list = await t.fetchObjectList({ url }, undefined, await t.matFor(url));
    const photo = list.find((o) => o.hash === PHOTO.hash);
    assert.ok(photo && photo.name === PHOTO.name && photo.mime === PHOTO.mime && photo.area === 'photos', JSON.stringify(list));
    const both = list.find((o) => o.hash === BOTH.hash);
    assert.ok(both && both.area === 'documents' && both.name === BOTH.name, 'the content kept on its own keeps its area and name');
    for (const x of [PHOTO, ONLY_NEST, BOTH, SLOW]) {
      const b = await t.folderDownload(url, x.hash);
      assert.ok(b && Buffer.from(await b.arrayBuffer()).equals(x.bytes), `${x.name ?? x.path} reads back`);
    }
    assert.deepStrictEqual((await t.folderEntries(url, ONLY_NEST.folder)).map((e) => [e.path, e.hash, e.mtime]), [[ONLY_NEST.path, ONLY_NEST.hash, 11]]);
    assert.deepStrictEqual((await t.folderEntries(url, BOTH.folder)).map((e) => [e.path, e.hash]), [[BOTH.path, BOTH.hash]]);
    const folders = await t.folderList(url);
    assert.deepStrictEqual(folders.map((f) => f.name).sort(), [BOTH.folderName, ONLY_NEST.folderName].sort(), 'the folders keep their names (sealed)');
    assert.ok(folders.every((f) => f.device === ONLY_NEST.device));
  });

  await check('6 no name, path, plain hash or plaintext run lies anywhere on the Nest', async () => {
    const files = nestFiles();
    const needles = [HASHLESS.name, 'Kontoauszug 4307s', PHOTO.name, SLOW.name, BOTH.name, ONLY_NEST.path, BOTH.path, 'Kreta/2025', ONLY_NEST.folderName, BOTH.folderName, ONLY_NEST.device, 'Mietvertrag 4307i', 'Zeugnis 4307i'];
    for (const x of [PHOTO, ONLY_NEST, BOTH, SLOW]) needles.push(x.hash);
    for (const needle of needles) {
      for (const enc of [Buffer.from(needle, 'utf8'), Buffer.from(needle, 'utf16le')]) {
        const hit = files.find((f) => f.bytes.includes(enc));
        assert.ok(!hit, `„${needle}" lies readable in ${hit?.path}`);
      }
    }
    for (const x of [PHOTO, ONLY_NEST, BOTH, SLOW, { ...HASHLESS, hash: sha(HASHLESS.bytes) }]) {
      const hit = files.find((f) => f.bytes.includes(Buffer.from(x.hash, 'hex')));
      assert.ok(!hit, `a raw plain hash lies in ${hit?.path}`);
      const blocks = new Map();
      for (let o = 0; o + 32 <= x.bytes.length; o += 32) {
        const k = x.bytes.readBigUInt64LE(o);
        if (!blocks.has(k)) blocks.set(k, []);
        blocks.get(k).push(o);
      }
      for (const f of files) {
        const b = f.bytes;
        for (let i = 0; i + 32 <= b.length; i++) {
          const at = blocks.get(b.readBigUInt64LE(i));
          if (!at) continue;
          for (const o of at) assert.ok(!b.subarray(i, i + 32).equals(x.bytes.subarray(o, o + 32)), `plaintext of ${x.name ?? x.path} lies in ${f.path} at ${i}`);
        }
      }
    }
  });
  await check('7 a count that cannot be read keeps the plain routes open (4307s)', async () => {
    const d2 = mkdtempSync(join(tmpdir(), 'nest-reseal-count-'));
    try {
      const s2 = openNestStore(d2); // no folder tables: the folder counts cannot be read
      assert.strictEqual(s2.legacyCounts().files, null);
      assert.strictEqual(s2.closeLegacyIfEmpty(), false, 'not „empty"');
      assert.strictEqual(s2.legacyClosed(), false);
      s2.close();
    } finally {
      rmSync(d2, { recursive: true, force: true });
    }
  });
} finally {
  handle.server.close();
  rmSync(dir, { recursive: true, force: true });
}

if (failed) { console.log(`\nnest-reseal.smoke: ${failed} RED`); process.exit(1); }
console.log('\nnest-reseal.smoke: all green');
process.exit(0);
