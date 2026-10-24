// Smoke: the native IndexedDB mirror is sealed (2949be, CEO 2949bf option A).
//
// `mirrorFileBody` (src/app/lib/native/idb-mirror.ts) — what the dump writes —
// and `openMirrorFile` (storage-mirror-boot.ts) — what the start opens — against
// a stand-in shell that answers `plugin:aregolandnative|mirror_seal/open` like
// MirrorSealKey.kt (a key per „device"; a reset key store = a new key).
//
//   1. With a key store the file is `{v:2, db, sealed}` and carries none of the
//      plaintext (no session record, no key bytes readable).
//   2. The start opens it to the same dump.
//   3. A shell without a key store (Linux desktop, an older Android shell)
//      writes no mirror at all — never the plaintext (3406); a `v:1` file left
//      from before is still read unchanged by the start.
//   4. A key store that refuses for another reason: nothing is written (null),
//      never the plaintext — also when its text contains „not found" (4b);
//      an older shell without the command writes no plaintext either (4c).
//   5. Key store reset (`mirror_key_gone`): the file is deleted, the start gets
//      `null` (no restore, no plaintext fallback, no crash).
//   6. Any other refusal at the start throws — the restore counts as failed and
//      the file stays.
//   7. A dump on a shell without a key store writes no file and removes the
//      plaintext one left from before (3406).
//   8. One database is dumped at most once per 30 s (3784: the freund PC's page
//      parsed 63 M characters of sealed answers in five minutes); an unchanged
//      one is not sealed again; what waits goes when the page is hidden.
//
// Mutant (tests/mutants/tests/idb-mirror-sealed.smoke.mjs.patch): a refusing key
// store falls back to the plaintext — 4 goes red.
//
// Runs as:  npx tsx tests/idb-mirror-sealed.smoke.mjs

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

// The stand-in shell: AES-GCM under a per-„device" key, like MirrorSealKey.kt.
let deviceKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
let mode = 'keystore'; // 'keystore' | 'none' | 'refuse'
const deleted = [];
const b64 = (u8) => Buffer.from(u8).toString('base64');
const unb64 = (s) => new Uint8Array(Buffer.from(s, 'base64'));
async function shell(cmd, args) {
  if (cmd === 'app_storage_delete') { deleted.push(args.storageKey); return null; }
  if (mode === 'none') throw 'mirror_seal_unavailable';
  if (mode === 'refuse') throw 'KeyStoreException: keystore busy';
  if (mode === 'keyNotFound') throw 'java.security.UnrecoverableKeyException: Key not found';
  if (mode === 'oldShell') throw `command ${cmd} not found`;
  if (cmd === 'plugin:aregolandnative|mirror_seal') {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, deviceKey, unb64(args.dataB64)));
    const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
    return { dataB64: b64(out) };
  }
  if (cmd === 'plugin:aregolandnative|mirror_open') {
    const blob = unb64(args.dataB64);
    try {
      const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: blob.subarray(0, 12) }, deviceKey, blob.subarray(12));
      return { dataB64: b64(new Uint8Array(pt)) };
    } catch {
      throw 'java.lang.IllegalStateException: mirror_key_gone';
    }
  }
  throw `command ${cmd} not found`;
}
globalThis.__TAURI_INTERNALS__ = { invoke: (cmd, args) => shell(cmd, args), transformCallback: () => 0 };

const { mirrorFileBody, MIRROR_UNSEALABLE } = await import('../src/app/lib/native/idb-mirror.ts');
const { openMirrorFile } = await import('../src/app/lib/native/storage-mirror-boot.ts');
const invoke = (cmd, args) => shell(cmd, args);

let failed = false;
const ok = (label, cond) => { console.log(`${cond ? '✓' : '✗'} ${label}`); if (!cond) failed = true; };

const DB = 'aregoland-signal';
const dump = { v: 1, db: DB, stores: { sessions: [{ k: 'peer-1', v: { record: 'SESSION-SECRET-BYTES' } }] } };
const payload = JSON.stringify(dump);

mode = 'keystore';
const sealedBody = await mirrorFileBody(DB, payload);
const sealedFile = JSON.parse(sealedBody ?? '{}');
ok('1 with a key store the file is v:2 and sealed', sealedFile.v === 2 && sealedFile.db === DB && typeof sealedFile.sealed === 'string');
ok('1 … and carries none of the plaintext', !sealedBody.includes('SESSION-SECRET') && !Buffer.from(sealedFile.sealed, 'base64').toString('latin1').includes('SESSION-SECRET'));

const opened = await openMirrorFile(invoke, DB, sealedBody);
ok('2 the start opens it to the same dump', JSON.stringify(opened) === payload);

mode = 'none';
const plainBody = await mirrorFileBody(DB, payload);
ok('3 without a key store no file is written — never the v:1 plaintext', plainBody === MIRROR_UNSEALABLE);
ok('3 … and a v:1 file from before is still read unchanged by the start', JSON.stringify(await openMirrorFile(invoke, DB, payload)) === payload);

mode = 'refuse';
ok('4 a refusing key store writes nothing — never the plaintext', (await mirrorFileBody(DB, payload)) === null);

// 2949bl: a key-store error that merely contains „not found" is a refusal, not
// a shell without the command.
mode = 'keyNotFound';
ok('4b a key-store error „Key not found" writes nothing — never the plaintext', (await mirrorFileBody(DB, payload)) === null);
mode = 'oldShell';
ok('4c an older shell that does not know the command writes no plaintext either', (await mirrorFileBody(DB, payload)) === MIRROR_UNSEALABLE);

mode = 'keystore';
deviceKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']); // key store reset
deleted.length = 0;
const afterReset = await openMirrorFile(invoke, DB, sealedBody);
ok('5 key store reset: no restore', afterReset === null);
ok('5 … and the file is dropped', deleted.includes(`idb/${DB}.json`));

mode = 'refuse';
let threw = false;
try { await openMirrorFile(invoke, DB, sealedBody); } catch { threw = true; }
ok('6 any other refusal at the start throws (the file stays)', threw);

// 7 (3406): a real dump on a shell that cannot seal removes the old file and
// writes none. IndexedDB stand-in: the Signal store exists with one session.
const puts = [];
let sessionTurn = 0;
const docListeners = [];
globalThis.document = { visibilityState: 'visible', addEventListener: (_e, fn) => docListeners.push(fn) };
const origShell = shell;
globalThis.__TAURI_INTERNALS__.invoke = (cmd, args) => {
  if (cmd === 'app_storage_write' || cmd === 'app_storage_rename') { puts.push(args.storageKey ?? args.toKey); return null; }
  return origShell(cmd, args);
};
globalThis.indexedDB = {
  open: () => {
    const req = {};
    queueMicrotask(() => {
      req.result = {
        objectStoreNames: { contains: () => true },
        transaction: () => {
          const tx = {};
          tx.objectStore = () => ({
            keyPath: null,
            getAllKeys: () => ({ result: ['peer-1'] }),
            getAll: () => ({ result: [{ record: 'SESSION-SECRET-BYTES', n: sessionTurn }] }),
          });
          setTimeout(() => tx.oncomplete?.(), 0);
          return tx;
        },
        close() {},
      };
      req.onsuccess?.();
    });
    return req;
  },
};
const { initIdbMirror, notifyIdbMirror } = await import('../src/app/lib/native/idb-mirror.ts');
mode = 'none';
deleted.length = 0;
initIdbMirror();
notifyIdbMirror(DB);
await new Promise((r) => setTimeout(r, 2_300));
ok('7 a dump without a key store writes no file', puts.length === 0);
ok('7 … and removes the plaintext file from before', deleted.includes(`idb/${DB}.json`));

// 8 (3784)
mode = 'keystore';
const MLS = 'aregoland-mls-groups';
const seals = () => puts.filter((k) => k === `idb/${MLS}.json`).length;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
notifyIdbMirror(MLS);
await wait(2_300);
ok('8 the first write is dumped after 2 s', seals() === 1);
sessionTurn++;
notifyIdbMirror(MLS);
await wait(2_300);
ok('8 a second write within 30 s waits for its turn', seals() === 1);
document.visibilityState = 'hidden';
for (const fn of docListeners) fn();
await wait(100);
ok('8 … and goes at once when the page is hidden', seals() === 2);
notifyIdbMirror(MLS);
document.visibilityState = 'visible';
for (const fn of docListeners) fn();
document.visibilityState = 'hidden';
for (const fn of docListeners) fn();
await wait(100);
ok('8 an unchanged database is not sealed again', seals() === 2);

console.log(failed ? '\nES GIBT ROTE PRUEFUNGEN' : '\nidb-mirror-sealed: all green');
process.exit(failed ? 1 : 0);
