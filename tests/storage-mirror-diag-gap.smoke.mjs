// Smoke: the native localStorage mirror writes a diagnostics key at most once a
// minute (4488, `0 App Module.md` 0.11 „Mirror").
//
// On Android every mirror write is an IPC call that holds the page until the
// file is written. The diagnostics rings (`aregoland_diag_*`, declared
// `stays: "diagnostics"`) are rewritten every few seconds while a probe
// records: kind's page was blocked 37 % of 300 s, 259 such calls. Driven here
// on the real vault (`local-vault.ts`) and the real mirror (`storage-mirror.ts`)
// against a stand-in shell that counts the `app_storage_*` calls per file:
//
//   1. A diagnostics key changed 40× in a minute is written once at the start
//      and once when its gap is over — not 40×.
//   2. Its last state is what lands (the waiting write carries the newest value).
//   3. An ordinary key next to it is written after every quiet 1.5 s, as before.
//   4. What waits goes when the page is hidden — before the gap is over.
//   5. A removed diagnostics key is removed in the store too (after its gap).
//
// Mutant (tests/mutants/tests/storage-mirror-diag-gap.smoke.mjs.patch): the
// slow lane off (`isDiagnosticsName` answers false) — 1 goes red.
//
// Runs as:  npx tsx tests/storage-mirror-diag-gap.smoke.mjs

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
const diagKey = localKeyFamily('aregoland_diag_', { stays: 'diagnostics', why: 'Mitschnitte der Diagnose-Sonden dieses Geräts.' });
const contactsKey = localKey('aregoland_contacts', { stays: 'device', why: 'Testschlüssel.' });
const diag = diagKey('connection');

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

// The diagnostics key's file: its first change goes after the usual 1.5 s.
const diagFiles = await fileFor(() => localStorage.setItem(diag, JSON.stringify({ n: 0 })));
ok(diagFiles.length === 1, `the first diagnostics write reaches the store (${diagFiles.length} file)`);
const diagFile = diagFiles[0];
const contactFiles = await fileFor(() => localStorage.setItem(contactsKey, '[]'));
const contactFile = contactFiles[0];
ok(contactFiles.length === 1 && contactFile !== diagFile, 'the ordinary key has its own file');

// 1–3: one minute of a busy probe and a contact change every 3 s.
const startDiag = writes.get(diagFile);
const startContact = writes.get(contactFile);
for (let i = 1; i <= 40; i++) {
  localStorage.setItem(diag, JSON.stringify({ n: i }));
  if (i % 2 === 0) localStorage.setItem(contactsKey, JSON.stringify([{ i }]));
  await advance(1_500);
}
await advance(3_000); // 63 s after the first write: the gap is over
const diagWrites = writes.get(diagFile) - startDiag;
ok(diagWrites === 1, `1: 40 diagnostics changes in a minute → ${diagWrites} write (want 1)`);
ok(files.get(diagFile) !== undefined, '2: the diagnostics file lies in the store');
const contactWrites = writes.get(contactFile) - startContact;
ok(contactWrites >= 15, `3: the ordinary key is written as before (${contactWrites} writes for 20 changes 3 s apart)`);

// 2: the newest value landed — the file equals what the vault stores now.
const { storedValueToFile, keyToFile } = mirror;
const rawDiag = vault.vaultRawKeys().find((k) => keyToFile(k) === diagFile);
const want = Buffer.from(storedValueToFile(rawDiag, vault.vaultRawGet(rawDiag))).toString('latin1');
ok(files.get(diagFile) === want, '2: the file holds the newest diagnostics state');

// 4: inside the next gap, the page is hidden — the waiting write goes at once.
localStorage.setItem(diag, JSON.stringify({ n: 'last' }));
await advance(2_000);
const beforeHide = writes.get(diagFile);
doc.visibilityState = 'hidden';
doc.dispatchEvent(new Event('visibilitychange'));
await settle();
await advance(0);
ok(writes.get(diagFile) === beforeHide + 1, '4: hidden → the waiting diagnostics write goes before its gap is over');
const want2 = Buffer.from(storedValueToFile(rawDiag, vault.vaultRawGet(rawDiag))).toString('latin1');
ok(files.get(diagFile) === want2, '4: and carries the newest state');
doc.visibilityState = 'visible';

// 5: a removed diagnostics key leaves the store too.
localStorage.removeItem(diag);
await advance(63_000);
ok(!files.has(diagFile), '5: the removed diagnostics key is gone from the store');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
