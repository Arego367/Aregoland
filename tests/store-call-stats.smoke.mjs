// Smoke: the page-load measure names what the native store held the page for,
// per page key of the mirror (4518, `0 App Module.md` 0.11 „Mirror", 0.130).
//
// kind's page stayed 50–90 % blocked under the store's invoke after 4488 and
// 4518b, and its red text could not say which key's mirror writes held it.
// Driven on the real vault, mirror and store bridge against a stand-in shell
// that holds the page 3 ms per call:
//
//   1. The mirror books each write under the PAGE name of the key (not the
//      sealed stored name), with its bytes and the time the calls held the page.
//   2. A key that was not written is not in the list.
//   3. The page-load text of a busy window carries „Ablage …" and the key.
//   4. The calls are booked per area of the store (4518j: kv, handover, idb, ck).
//
// Mutant (tests/mutants/tests/store-call-stats.smoke.mjs.patch): the mirror
// books nothing per key — 1 goes red.
//
// Runs as:  npx tsx tests/store-call-stats.smoke.mjs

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
  invoke: (cmd, args) => { const t0 = performance.now(); while (performance.now() - t0 < 3) { /* the shell holds the page */ } return shell(cmd, args); },
};
const shell = async (cmd, args) => {
  {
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
  }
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

const stats = await import('../src/app/lib/native/store-call-stats.ts');
const { randomBytes } = await import('node:crypto');
const before = stats.storeCallSnapshot();
localStorage.setItem(bigKey, JSON.stringify({ pad: randomBytes(40_000).toString('base64') }));
await advance(2_000);
const diff = stats.storeCallDiff(before, stats.storeCallSnapshot());
const entry = diff.keys.find(([k]) => k === 'aregoland_sync_history_v1');
ok(!!entry, `1: the write is booked under the page name (${diff.keys.map(([k]) => k).join(', ') || 'nothing'})`);
ok(entry && entry[1].n === 1 && entry[1].bytes > 50_000, `1: one write with its bytes (${entry && entry[1].bytes})`);
ok(entry && entry[1].heldMs >= 6, `1: and the time the shell held the page (${entry && entry[1].heldMs.toFixed(1)} ms for its calls)`);
ok(diff.total.n >= 2 && !!entry && diff.total.heldMs >= entry[1].heldMs - 0.01, `1: the total counts the calls (${diff.total.n})`);
ok(!diff.keys.some(([k]) => k === 'aregoland_contacts'), '2: an unwritten key is not listed');
// 4518j: the calls are booked per area of the store too (the mirror's files lie under kv/).
const kv = diff.areas.find(([a]) => a === 'kv');
ok(!!kv && kv[1].n === diff.total.n && kv[1].heldMs >= 6, `4: the mirror's calls are booked under area kv (${diff.areas.map(([a, c]) => a + ' ' + c.n).join(', ')})`);
ok(stats.storeAreaOf('handover/s/0003') === 'handover' && stats.storeAreaOf('idb/x.json') === 'idb' && stats.storeAreaOf('') === '?', '4: the area is the first segment of the file name');

const { windowResult } = await import('../src/app/lib/testmode/page-load.ts');
const w = { ms: 60_000, hiddenMs: 0, pausedMs: 0, heldMs: 0, blockedMs: 40_000, longestBlockMs: 3_000, longestBlockCalls: null, longestBlockFirst: null,
  gets: new Map(), sets: new Map(), parses: { n: 0, chars: 0 }, parseFrom: new Map(), setFrom: new Map(), scriptFrom: new Map(), storeChars: 0, slowTicks: { n: 0, chars: 0 }, heap: null,
  store: { total: { n: 20, bytes: 2_000_000, heldMs: 10_400 }, keys: [['aregoland_sync_history_v1', { n: 6, bytes: 1_500_000, heldMs: 8_000 }]],
    areas: [['handover', { n: 14, bytes: 500_000, heldMs: 2_400 }], ['kv', { n: 6, bytes: 1_500_000, heldMs: 8_000 }]] } };
const text = windowResult(w, 0).error ?? '';
ok(/Ablage 20×\/2\.0MB hielt 10\.4 s \[handover 14×\/2\.4s, kv 6×\/8\.0s\] \(Spiegel sync_history_v1×6\/1\.5MB\/8\.0s\)/.test(text), `3: the red text names it (${text.slice(text.indexOf('Ablage'), text.indexOf('Ablage') + 80)})`);
ok(text.length <= 'Die Seite war beschäftigt: '.length + 500, `3: and stays within the 500 characters (${text.length})`);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
