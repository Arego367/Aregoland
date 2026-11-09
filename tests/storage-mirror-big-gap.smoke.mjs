// Smoke: the native localStorage mirror writes a BIG value at most once a
// minute, whatever its kind (4518, `0 App Module.md` 0.11 „Mirror").
//
// After 4488 (diagnostics keys once a minute) kind's page stayed blocked 91 %:
// every mirror write is an IPC call that holds the page on Android, and the
// big transport values (sync history ~380k, delivery queue, chat histories)
// went over the border whole on every change. Driven here on the real vault
// and the real mirror against a stand-in shell that counts the
// `app_storage_*` calls per file:
//
//   1. A big ordinary key changed 40× in a minute is written once at the start
//      and once when its gap is over — not 40×.
//   2. Its newest state is what lands.
//   3. A small key next to it is written after every quiet 1.5 s, as before.
//   4. What waits goes when the page is hidden — before the gap is over.
//   5. A big value that shrinks below the bound is back in the quick lane.
//
// Mutant (tests/mutants/tests/storage-mirror-big-gap.smoke.mjs.patch): big
// values never enter the slow lane — 1 goes red.
//
// Runs as:  npx tsx tests/storage-mirror-big-gap.smoke.mjs

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log(`✓ ${m}`); } else { fail++; console.error(`✗ ${m}`); } };

class FakeStorage {
  constructor() { this._m = new Map(); }
  getItem(k) { k = String(k); return this._m.has(k) ? this._m.get(k) : null; }
  setItem(k, v) { this._m.set(String(k), String(v)); }
  removeItem(k) { this._m.delete(String(k)); }
  clear() { this._m.clear(); }
  key(i) { return [...this._m.keys()][i] ?? null; }
}
Object.defineProperty(FakeStorage.prototype, 'length', { configurable: true, enumerable: true, get() { return this._m.size; } });
globalThis.Storage = FakeStorage;
const win = new EventTarget();
globalThis.window = win;
const ls = new FakeStorage();
win.localStorage = ls; globalThis.localStorage = ls;
Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true, writable: true });
const doc = new EventTarget();
doc.visibilityState = 'visible';
globalThis.document = doc;

// The stand-in shell: files by name, every call counted.
const files = new Map();
const writes = new Map(); // final file → number of completed puts (rename)
const deletes = new Map();
win.__TAURI_INTERNALS__ = {
  transformCallback: () => 0,
  invoke: async (cmd, args) => {
    if (cmd === 'app_storage_write') {
      const prev = args.append ? files.get(args.storageKey) ?? '' : '';
      files.set(args.storageKey, prev + Buffer.from(args.dataB64, 'base64').toString('latin1'));
      return null;
    }
    if (cmd === 'app_storage_rename') {
      files.set(args.toKey, files.get(args.fromKey) ?? '');
      files.delete(args.fromKey);
      writes.set(args.toKey, (writes.get(args.toKey) ?? 0) + 1);
      return null;
    }
    if (cmd === 'app_storage_delete') {
      if (files.delete(args.storageKey)) deletes.set(args.storageKey, (deletes.get(args.storageKey) ?? 0) + 1);
      return null;
    }
    if (cmd === 'app_storage_list') return [...files.keys()].filter((f) => f.startsWith(args.prefix));
    throw `command ${cmd} not found`;
  },
};

const vault = await import('../src/app/lib/vault/local-vault.ts');
const opened = await vault.openDeviceVault();
ok(opened.state === 'open', `the vault opens (${opened.state})`);

const { localKey, localKeyFamily } = await import('../src/app/lib/local-store.ts');
const bigKey = localKey('aregoland_sync_history_v1', { stays: 'transport', why: 'Testschlüssel.' });
const contactsKey = localKey('aregoland_contacts', { stays: 'device', why: 'Testschlüssel.' });
void localKeyFamily;

// A clock of our own from here on — the mirror's timers run on it.
let now = 1_800_000_000_000;
let seq = 0;
let timers = [];
const realSetImmediate = globalThis.setImmediate;
Date.now = () => now;
globalThis.setTimeout = (fn, ms = 0) => { const id = ++seq; timers.push({ id, at: now + ms, fn }); return id; };
globalThis.clearTimeout = (id) => { timers = timers.filter((t) => t.id !== id); };
const settle = async () => { for (let i = 0; i < 50; i++) await new Promise((r) => realSetImmediate(r)); };
async function advance(ms) {
  const end = now + ms;
  for (;;) {
    timers.sort((a, b) => a.at - b.at);
    const t = timers[0];
    if (!t || t.at > end) break;
    timers.shift();
    now = Math.max(now, t.at);
    t.fn();
    await settle();
  }
  now = end;
  await settle();
}

const mirror = await import('../src/app/lib/native/storage-mirror.ts');
mirror.initStorageMirror();
// The full sweep 8 s after init fills the mirror; count from after it.
await advance(9_000);

/** The mirror file for a page key: the file that changed when only it changed. */
async function fileFor(write) {
  const snap = new Map(writes);
  write();
  await advance(2_000);
  const changed = [...writes].filter(([f, n]) => n !== (snap.get(f) ?? 0)).map(([f]) => f);
  return changed;
}

const { BIG_MIRROR_CHARS, storedValueToFile, keyToFile } = mirror;
// Random filler: the vault seals (and may pack) a value — what counts is the stored form.
const { randomBytes } = await import('node:crypto');
const big = (tag) => JSON.stringify({ tag, pad: randomBytes(BIG_MIRROR_CHARS * 2).toString('base64') });

const bigFiles = await fileFor(() => localStorage.setItem(bigKey, big(0)));
ok(bigFiles.length === 1, `the first big write reaches the store (${bigFiles.length} file)`);
const bigFile = bigFiles[0];
const contactFiles = await fileFor(() => localStorage.setItem(contactsKey, '[]'));
const contactFile = contactFiles[0];
ok(contactFiles.length === 1 && contactFile !== bigFile, 'the small key has its own file');

const startBig = writes.get(bigFile);
const startContact = writes.get(contactFile);
for (let i = 1; i <= 40; i++) {
  localStorage.setItem(bigKey, big(i));
  if (i % 2 === 0) localStorage.setItem(contactsKey, JSON.stringify([{ i }]));
  await advance(1_500);
}
await advance(3_000);
const bigWrites = writes.get(bigFile) - startBig;
ok(bigWrites === 1, `1: 40 changes of a big value in a minute → ${bigWrites} write (want 1)`);
const contactWrites = writes.get(contactFile) - startContact;
ok(contactWrites >= 15, `3: the small key is written as before (${contactWrites} writes for 20 changes 3 s apart)`);

const rawBig = vault.vaultRawKeys().find((k) => keyToFile(k) === bigFile);
const fileNow = () => Buffer.from(storedValueToFile(rawBig, vault.vaultRawGet(rawBig))).toString('latin1');
ok(files.get(bigFile) === fileNow(), '2: the file holds the newest big state');

// 4: inside the next gap, the page is hidden.
localStorage.setItem(bigKey, big('last'));
await advance(2_000);
const beforeHide = writes.get(bigFile);
doc.visibilityState = 'hidden';
doc.dispatchEvent(new Event('visibilitychange'));
await settle();
await advance(0);
ok(writes.get(bigFile) === beforeHide + 1, '4: hidden → the waiting big write goes before its gap is over');
ok(files.get(bigFile) === fileNow(), '4: and carries the newest state');
doc.visibilityState = 'visible';

// 5: shrunk below the bound → after its gap it is written, and from then on quick.
await advance(63_000);
localStorage.setItem(bigKey, '[]');
await advance(63_000);
const afterShrink = writes.get(bigFile);
localStorage.setItem(bigKey, '[1]');
await advance(2_000);
ok(writes.get(bigFile) === afterShrink + 1, '5: a value below the bound goes after the quiet 1.5 s again');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
