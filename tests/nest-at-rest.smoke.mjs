// Smoke: Nest content sealed at rest, end to end (4307h; card 10 „Nest —
// content sealed at rest", format `core/src/formats/nest_rest.rs`).
//
// A Nest may run on a rented server or keep its bytes in S3, so whoever hosts
// it must learn nothing about the files. Driven: the REAL app client — the
// byte transport (`nest-byte-transport.ts`), the folder sync
// (`folder-sync.ts`) and the piece client (`nest-piece-client.ts`) — against
// the REAL byte server on a temp folder. A photo with a known name, type and
// folder path goes up twice: as a file of a synced folder and on its own.
// Then every byte the Nest keeps is read raw — nest.db, its -wal and -shm,
// and every file below the Nest's folder (the objects, the upload reports) —
// and searched for:
//
//   1. the file's name, its type, its folder path, the folder's name and the
//      device's name,
//   2. the plaintext's SHA-256 hex,
//   3. any 64-byte run of the plaintext (every aligned 32-byte block of it is
//      looked for at every offset — a 64-byte run anywhere holds one),
//
// and none may be there. Then it reads back: the whole file (hash checked)
// and a range across a sealed piece border; the per-area numbers the Nest
// card shows come from the sealed metas this device opened.
//
// Mutant (tests/mutants/tests/nest-at-rest.smoke.mjs.patch): the app sends
// each piece unsealed (the tag room left empty) — 3 goes red.
//
// Run:  npx tsx tests/nest-at-rest.smoke.mjs

import assert from 'node:assert';
import { once } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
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
const SECRET = 'secret-nest-at-rest-4307h';
mem.aregoland_eudi_hash = 'f'.repeat(64);
mem.aregoland_account_secret = SECRET;

// ── The Nest ─────────────────────────────────────────────────────────────────
const { createFsStorage } = await import('../daemon/nest/fs-storage.js');
const { openNestStore } = await import('../daemon/nest/account-store.js');
const { createNestStorage } = await import('../daemon/nest/nest-storage.js');
const { startByteServer } = await import('../daemon/nest/byte-server.js');
const { smokePort } = await import('../signaling-server/test-port.mjs');
const dir = mkdtempSync(join(tmpdir(), 'nest-at-rest-'));
const store = openNestStore(dir);
const nestStorage = createNestStorage({ backend: createFsStorage(dir), store, limitBytes: null });
const cfg = { bytePort: await smokePort(), byteHost: '127.0.0.1', byteMaxBytes: 1 << 20, allowedOrigins: '', dataDir: join(dir, 'data') };
const handle = startByteServer({ cfg, nestStorage, accountSecret: SECRET, store, account: { deviceId: 'AC-4307-H000', deviceName: 'Nest' } });
await once(handle.server, 'listening');
const url = `http://127.0.0.1:${cfg.bytePort}`;

const { whenCards } = await import('../src/app/lib/core/app-core.ts');
await whenCards();
const { syncFolderOnce } = await import('../src/app/lib/nest/folder-sync.ts');
const { getNestByteTransport } = await import('../src/app/lib/nest/nest-byte-transport.ts');
const { uploadToNest, downloadFromNest } = await import('../src/app/lib/nest/nest-piece-client.ts');
const { nestRestAddress } = await import('../src/app/lib/nest/nest-rest-crypto.ts');
const t = getNestByteTransport();
t.setEndpoints([{ url, deviceId: 'AC-4307-H000' }]);

// ── The photo ────────────────────────────────────────────────────────────────
const NAME = 'Strand-Sonnenuntergang-4307.jpg';
const SOLO_NAME = 'Urlaub-Einzelbild-4307.jpg';
const MIME = 'image/jpeg';
const FOLDER_NAME = 'Ferienbilder-4307';
const PATH = `Ferien/2026/Mallorca/${NAME}`;
const DEVICE = 'Laptop-von-Aras-4307';
// 2.5 MiB: three sealed pieces; a JPEG head, then random „picture" bytes.
const photo = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), randomBytes(2.5 * 1024 * 1024 - 4)]);
const HASH = createHash('sha256').update(photo).digest('hex');

const shellFiles = new Map();
let clock = 1000;
const shell = {
  async list() { return [...shellFiles].map(([path, f]) => ({ path, size: f.blob.size, mtime: f.mtime })); },
  async read(_root, path) { const f = shellFiles.get(path); if (!f) throw new Error('gone'); return f.blob; },
  async write(_root, path, blob) { shellFiles.set(path, { blob, mtime: ++clock }); },
  async remove(_root, path) { shellFiles.delete(path); },
  async freeSpace() { return 1e9; },
  async pick() { return null; },
};
const folder = { id: 'at-rest-folder-4307h', name: FOLDER_NAME, root: '/home/aras/Bilder', mode: 'keep', on: true, nestUrl: url };

/** Every file the Nest keeps, read raw. */
function nestFiles() {
  const out = [];
  const walk = (d) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p); else out.push({ path: p, bytes: readFileSync(p) });
    }
  };
  walk(dir);
  return out;
}

try {
  await check('0 up: the photo as a folder file and on its own', async () => {
    shellFiles.set(PATH, { blob: new Blob([photo]), mtime: ++clock });
    const r = await syncFolderOnce(folder, shell, DEVICE);
    assert.ok(r.ok && r.uploaded === 1, JSON.stringify(r));
    // On its own, as the Nest card's „In mein Nest legen" does — through the
    // transport's material (the at-rest keys from the account secret).
    const mat = await t.ensureMaterial();
    const solo = await uploadToNest(url, mat, { hash: HASH, area: 'photos', name: SOLO_NAME, mime: MIME, blob: new Blob([photo]) });
    assert.strictEqual(solo.kind, 'ok', JSON.stringify(solo));
    const addr = await nestRestAddress(mat.rest, HASH);
    const row = nestStorage.restObject(addr);
    assert.ok(row, 'the Nest holds it under its address');
    assert.strictEqual(row.pinned, true, 'the solo upload pins the same object (one copy, deduped)');
    assert.strictEqual(nestStorage.listRest().length, 1, 'one sealed object for both');
  });

  const files = nestFiles();
  const db = files.filter((f) => /nest\.db(-wal|-shm)?$/.test(f.path));
  const objects = files.filter((f) => f.path.startsWith(join(dir, 'objects')));

  await check('1 no name, type, folder path, folder name or device name lies on the Nest', async () => {
    assert.ok(db.some((f) => f.path.endsWith('nest.db')), 'nest.db read');
    assert.ok(db.some((f) => f.path.endsWith('nest.db-wal')), 'nest.db-wal read');
    assert.ok(objects.length >= 1, 'the object files read');
    for (const needle of [NAME, SOLO_NAME, 'Sonnenuntergang', MIME, PATH, 'Ferien/2026', 'Mallorca', FOLDER_NAME, DEVICE]) {
      for (const enc of [Buffer.from(needle, 'utf8'), Buffer.from(needle, 'utf16le')]) {
        const hit = files.find((f) => f.bytes.includes(enc));
        assert.ok(!hit, `„${needle}" lies readable in ${hit?.path}`);
      }
    }
  });

  await check('2 the plaintext SHA-256 lies nowhere', async () => {
    const needles = [Buffer.from(HASH), Buffer.from(HASH.toUpperCase()), Buffer.from(HASH, 'hex')];
    for (const n of needles) {
      const hit = files.find((f) => f.bytes.includes(n));
      assert.ok(!hit, `the plain hash lies in ${hit?.path}`);
    }
  });

  await check('3 no 64-byte run of the plaintext lies anywhere', async () => {
    // Any 64-byte run of the photo holds one of its aligned 32-byte blocks:
    // index them by their first 8 bytes, then look at every offset.
    const blocks = new Map();
    for (let o = 0; o + 32 <= photo.length; o += 32) {
      const k = photo.readBigUInt64LE(o);
      if (!blocks.has(k)) blocks.set(k, []);
      blocks.get(k).push(o);
    }
    for (const f of files) {
      const b = f.bytes;
      for (let i = 0; i + 32 <= b.length; i++) {
        const at = blocks.get(b.readBigUInt64LE(i));
        if (!at) continue;
        for (const o of at) {
          assert.ok(!b.subarray(i, i + 32).equals(photo.subarray(o, o + 32)), `plaintext (photo offset ${o}) lies in ${f.path} at ${i}`);
        }
      }
    }
  });

  await check('4 read back: whole (hash checked) and a range across a piece border', async () => {
    const whole = await t.folderDownload(url, HASH);
    assert.ok(whole, 'the whole file came back');
    assert.ok(Buffer.from(await whole.arrayBuffer()).equals(photo), 'the same bytes');
    const mat = await t.ensureMaterial();
    const direct = await downloadFromNest(url, mat, HASH, { mime: MIME });
    assert.strictEqual(direct?.type, MIME);
    const off = 1024 * 1024 - 7;
    const range = await t.loadNestObjectRange(HASH, off, 300_000);
    assert.ok(range && Buffer.from(range).equals(photo.subarray(off, off + 300_000)), 'the range = the same bytes');
    const end = await t.loadNestObjectRange(HASH, photo.length - 5, 100, photo.length);
    assert.ok(end && Buffer.from(end).equals(photo.subarray(photo.length - 5)), 'a range past the end is cut');
  });

  await check('5 the listing and the card numbers come from the metas opened here', async () => {
    // The list one Nest answers (listNestObjects also asks this device's IndexedDB, which this run has none of).
    const list = await t.fetchObjectList({ url }, 'photos', await t.ensureMaterial());
    const row = list.find((o) => o.hash === HASH);
    assert.ok(row && row.name === SOLO_NAME && row.mime === MIME && row.sizeBytes === photo.length, JSON.stringify(list));
    const entries = await t.folderEntries(url, folder.id);
    assert.deepStrictEqual(entries.map((e) => e.path), [PATH]);
    const folders = await t.folderList(url);
    assert.ok(folders.some((f) => f.id === folder.id && f.name === FOLDER_NAME && f.device === DEVICE), JSON.stringify(folders));
    const s = await t.fetchNestSettings(url);
    assert.strictEqual(s.rest, 1, 'the Nest says rest: 1');
    assert.strictEqual(s.areas?.photos?.count, 1, `photos counted from the meta: ${JSON.stringify(s.areas)}`);
    assert.strictEqual(s.areas?.photos?.bytes, photo.length);
  });
} finally {
  handle.close?.();
  handle.server?.close();
  store.close();
  if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
}

console.log(failed ? `\nnest-at-rest.smoke: ${failed} RED` : '\nnest-at-rest.smoke: all green');
process.exit(failed ? 1 : 0);
