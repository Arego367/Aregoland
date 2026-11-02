// Smoke: the folder sync end to end (4225z/A, CEO 4225af; card 10 10.61).
//
// The REAL runner (src/app/lib/nest/folder-sync.ts) with the REAL core plan
// (wasm, card 10 part `folderSync`) against the REAL Nest byte server; only
// the folder is a stand-in (an in-memory FolderShell).
//   1. „Behalten": two files go up and are listed; one deleted here leaves the
//      Nest's list; a file another device brought comes down.
//   2. „Nur im Nest": a file goes up; the NEXT round (with the Nest's proof)
//      takes the local copy away; a later round deletes nothing in the Nest.
//   3. A Nest that does not answer: the round says so, nothing here is touched.
//   4. (4237) „Nur im Nest" → „Behalten" with the state forgotten
//      (`forgetFolderState`, as the card does): the files come back here and
//      the Nest keeps every one — the old state would read them as „deleted
//      here" and empty the Nest.
//
// Run:  npx tsx tests/folder-sync.smoke.mjs

import assert from 'node:assert';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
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
const SECRET = 'secret-folder-sync-4225ag';
mem.aregoland_eudi_hash = 'e'.repeat(64);
mem.aregoland_account_secret = SECRET;

// ── The Nest ─────────────────────────────────────────────────────────────────
const { createFsStorage } = await import('../daemon/nest/fs-storage.js');
const { openNestStore } = await import('../daemon/nest/account-store.js');
const { createNestStorage } = await import('../daemon/nest/nest-storage.js');
const { startByteServer } = await import('../daemon/nest/byte-server.js');
const { smokePort } = await import('../signaling-server/test-port.mjs');
const dir = mkdtempSync(join(tmpdir(), 'folder-sync-'));
const store = openNestStore(dir);
const nestStorage = createNestStorage({ backend: createFsStorage(dir), store, limitBytes: null });
const cfg = { bytePort: await smokePort(), byteHost: '127.0.0.1', byteMaxBytes: 1 << 20, allowedOrigins: '', dataDir: join(dir, 'data') };
const handle = startByteServer({ cfg, nestStorage, accountSecret: SECRET, store, account: { deviceId: 'AC-4225-AG01', deviceName: 'Nest' } });
await once(handle.server, 'listening');
const url = `http://127.0.0.1:${cfg.bytePort}`;

// ── An in-memory folder ──────────────────────────────────────────────────────
function memoryShell() {
  const roots = new Map();
  const files = (root) => { if (!roots.has(root)) roots.set(root, new Map()); return roots.get(root); };
  let clock = 1000;
  return {
    files,
    put(root, path, text) { files(root).set(path, { blob: new Blob([text]), mtime: ++clock }); },
    async list(root) { return [...files(root)].map(([path, f]) => ({ path, size: f.blob.size, mtime: f.mtime })); },
    async read(root, path) { const f = files(root).get(path); if (!f) throw new Error('gone'); return f.blob; },
    async write(root, path, blob) { files(root).set(path, { blob, mtime: ++clock }); },
    async remove(root, path) { files(root).delete(path); },
    async freeSpace() { return 1e9; },
    async pick() { return null; },
  };
}

const { syncFolderOnce, forgetFolderState } = await import('../src/app/lib/nest/folder-sync.ts');
const { getNestByteTransport } = await import('../src/app/lib/nest/nest-byte-transport.ts');
const { sha256HexOfBlob } = await import('../src/app/lib/sha256-stream.ts');
const { whenCards } = await import('../src/app/lib/core/app-core.ts');
await whenCards();
const t = getNestByteTransport();

try {
  await check('1 Behalten: up, deletion mirrored, a file from elsewhere comes down', async () => {
    const shell = memoryShell();
    const folder = { id: 'keep-folder-4225ag', name: 'Dokumente', root: '/home/a/Dokumente', mode: 'keep', on: true, nestUrl: url };
    shell.put(folder.root, 'a.txt', 'eins');
    shell.put(folder.root, 'sub/b.txt', 'zwei');
    let r = await syncFolderOnce(folder, shell, 'Laptop');
    assert.ok(r.ok, JSON.stringify(r));
    assert.strictEqual(r.uploaded, 2);
    assert.deepStrictEqual((await t.folderEntries(url, folder.id)).map((e) => e.path).sort(), ['a.txt', 'sub/b.txt']);

    await shell.remove(folder.root, 'sub/b.txt');
    r = await syncFolderOnce(folder, shell, 'Laptop');
    assert.strictEqual(r.deletedInNest, 1, JSON.stringify(r));
    assert.deepStrictEqual((await t.folderEntries(url, folder.id)).map((e) => e.path), ['a.txt']);

    // Another device brings c.txt.
    const blob = new Blob(['von woanders']);
    const hash = await sha256HexOfBlob(blob);
    assert.ok(await t.folderUpload(url, { hash, name: 'c.txt', mime: 'text/plain', blob }));
    assert.strictEqual((await t.folderChange(url, folder.id, { put: [{ path: 'c.txt', hash, size: blob.size, mtime: 1 }] })).put, 1);
    r = await syncFolderOnce(folder, shell, 'Laptop');
    assert.strictEqual(r.downloaded, 1, JSON.stringify(r));
    assert.strictEqual(await (await shell.read(folder.root, 'c.txt')).text(), 'von woanders');
  });

  await check('2 Nur im Nest: the copy goes only in the round after the proof, nothing deleted in the Nest', async () => {
    const shell = memoryShell();
    const folder = { id: 'nestonly-folder-4225ag', name: 'Videos', root: '/home/a/Videos', mode: 'nestOnly', on: true, nestUrl: url };
    shell.put(folder.root, 'film.mp4', 'viele bytes');
    let r = await syncFolderOnce(folder, shell);
    assert.strictEqual(r.uploaded, 1, JSON.stringify(r));
    assert.strictEqual(r.dropped, 0, 'not in the same round — no proof was asked yet');
    assert.ok(shell.files(folder.root).has('film.mp4'));
    r = await syncFolderOnce(folder, shell);
    assert.strictEqual(r.dropped, 1, JSON.stringify(r));
    assert.ok(!shell.files(folder.root).has('film.mp4'), 'the local copy went after the proof');
    r = await syncFolderOnce(folder, shell);
    assert.strictEqual(r.deletedInNest, 0, JSON.stringify(r));
    assert.deepStrictEqual((await t.folderEntries(url, folder.id)).map((e) => e.path), ['film.mp4']);
  });

  await check('4 Nur im Nest → Behalten: the files come back, the Nest keeps them', async () => {
    const shell = memoryShell();
    const folder = { id: 'switch-folder-4237', name: 'Bilder', root: '/home/a/Bilder', mode: 'nestOnly', on: true, nestUrl: url };
    shell.put(folder.root, 'a.jpg', 'bild eins');
    shell.put(folder.root, 'sub/b.jpg', 'bild zwei');
    await syncFolderOnce(folder, shell);
    let r = await syncFolderOnce(folder, shell);
    assert.strictEqual(r.dropped, 2, JSON.stringify(r));
    assert.strictEqual(shell.files(folder.root).size, 0, 'both copies went after the proof');
    forgetFolderState(folder.id);
    const keep = { ...folder, mode: 'keep' };
    r = await syncFolderOnce(keep, shell);
    assert.ok(r.ok, JSON.stringify(r));
    assert.strictEqual(r.deletedInNest, 0, JSON.stringify(r));
    assert.strictEqual(r.downloaded, 2, JSON.stringify(r));
    assert.strictEqual(await (await shell.read(folder.root, 'sub/b.jpg')).text(), 'bild zwei');
    assert.deepStrictEqual((await t.folderEntries(url, folder.id)).map((e) => e.path).sort(), ['a.jpg', 'sub/b.jpg']);
    // And the next round is quiet.
    r = await syncFolderOnce(keep, shell);
    assert.strictEqual(r.uploaded + r.downloaded + r.deletedHere + r.deletedInNest, 0, JSON.stringify(r));
  });

  await check('3 a Nest that does not answer: nothing here is touched', async () => {
    const shell = memoryShell();
    const folder = { id: 'dead-folder-4225ag', name: 'X', root: '/x', mode: 'nestOnly', on: true, nestUrl: 'http://127.0.0.1:1' };
    shell.put(folder.root, 'x.txt', 'bleibt');
    const r = await syncFolderOnce(folder, shell);
    assert.ok(r.unreachable, JSON.stringify(r));
    assert.ok(shell.files(folder.root).has('x.txt'));
  });
} finally {
  handle.close?.();
  handle.server?.close();
  store.close();
  rmSync(dir, { recursive: true, force: true });
}

console.log(failed ? `\nfolder-sync.smoke: ${failed} RED` : '\nfolder-sync.smoke: all green');
process.exit(failed ? 1 : 0);
