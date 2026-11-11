// Smoke: the handover writes at most one pass a minute on its own timer, and
// what is marked goes at once when the page is hidden or closes (4518,
// `0 App Module.md` 0.132 „When it is written").
//
// After 4675's segment reuse kind's Android page still held 21–48 s per 300 s
// in 250–420 handover store calls: the diagnostics log changes about once a
// second, and every change started a pass 3 s later (changed segment + index,
// two calls a file). Driven on the real handover (`native/handover.ts`) with
// a stand-in shell (seal/open and the file store) and a clock of our own:
//
//   1. A localStorage key changed every second for two minutes: at most 3
//      passes (want 2–3), not one every few seconds.
//   2. A busy page still writes: the first pass comes at most ~60 s after the
//      first change, though changes never stop.
//   3. A change inside the gap waits; the page hidden → it goes at once.
//   4. pagehide → it goes at once, whatever the visibility says.
//   5. A quiet page keeps the 3 s debounce after a pass's gap is over.
//
// Mutant (tests/mutants/tests/handover-pass-gap.smoke.mjs.patch): no gap
// (`HANDOVER_MIN_GAP_MS` 0) — 1 goes red.
//
// Runs as:  npx tsx tests/handover-pass-gap.smoke.mjs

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
// IndexedDB surfaces the hook touches; this smoke drives localStorage only.
globalThis.IDBObjectStore = class {};
globalThis.IDBCursor = class {};
globalThis.IDBIndex = class {};
globalThis.IDBFactory = class { deleteDatabase() {} };
globalThis.indexedDB = Object.assign(new globalThis.IDBFactory(), { databases: async () => [] });
const win = new EventTarget();
globalThis.window = win;
const ls = new FakeStorage();
win.localStorage = ls; globalThis.localStorage = ls;
Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true, writable: true });
const doc = new EventTarget();
doc.visibilityState = 'visible';
globalThis.document = doc;

const files = new Map();
let passes = 0;
win.__TAURI_INTERNALS__ = {
  transformCallback: () => 0,
  invoke: async (cmd, args) => {
    if (cmd.endsWith('|mirror_seal')) return { dataB64: Buffer.concat([Buffer.from('S:'), Buffer.from(args.dataB64, 'base64')]).toString('base64') };
    if (cmd.endsWith('|mirror_open')) return { dataB64: Buffer.from(args.dataB64, 'base64').subarray(2).toString('base64') };
    if (cmd === 'app_storage_write') {
      const prev = args.append ? files.get(args.storageKey) ?? Buffer.alloc(0) : Buffer.alloc(0);
      files.set(args.storageKey, Buffer.concat([prev, Buffer.from(args.dataB64, 'base64')]));
      return null;
    }
    if (cmd === 'app_storage_rename') {
      files.set(args.toKey, files.get(args.fromKey) ?? Buffer.alloc(0));
      files.delete(args.fromKey);
      if (args.toKey === 'handover/index') passes++;
      return null;
    }
    if (cmd === 'app_storage_stat') return files.has(args.storageKey) ? files.get(args.storageKey).length : null;
    if (cmd === 'app_storage_read') {
      const f = files.get(args.storageKey);
      return f ? f.subarray(args.offset, args.offset + args.maxLen).toString('base64') : null;
    }
    if (cmd === 'app_storage_delete') { files.delete(args.storageKey); return null; }
    if (cmd === 'app_storage_list') return [...files.keys()].filter((f) => f.startsWith(args.prefix));
    throw `command ${cmd} not found`;
  },
};

// A clock of our own — the handover's timers run on it.
let now = 1_800_000_000_000;
let seq = 0;
let timers = [];
const realSetImmediate = globalThis.setImmediate;
Date.now = () => now;
globalThis.setTimeout = (fn, ms = 0) => { const id = ++seq; timers.push({ id, at: now + ms, fn }); return id; };
globalThis.clearTimeout = (id) => { timers = timers.filter((t) => t.id !== id); };
const settle = async () => { for (let i = 0; i < 80; i++) await new Promise((r) => realSetImmediate(r)); };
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

const handover = await import('../src/app/lib/native/handover.ts');
handover.initHandover(10 * 60 * 60 * 1000); // no full pass inside this smoke
ok(handover.HANDOVER_MIN_GAP_MS === 60_000, `the gap is a minute (${handover.HANDOVER_MIN_GAP_MS} ms)`);

// 1 + 2: a change every second for two minutes.
let firstPassAt = null;
const start = now;
for (let i = 0; i < 120; i++) {
  localStorage.setItem('aregoland_diag_connection', JSON.stringify({ n: i }));
  await advance(1_000);
  if (passes > 0 && firstPassAt === null) firstPassAt = now - start;
}
ok(passes >= 2 && passes <= 3, `1: 120 changes in two minutes → ${passes} passes (want 2–3)`);
ok(firstPassAt !== null && firstPassAt <= 61_000, `2: a busy page still writes — the first pass after ${firstPassAt} ms`);

// 3: a change inside the gap waits; hidden → at once.
await advance(5_000);
const beforeHide = passes;
localStorage.setItem('aregoland_diag_connection', JSON.stringify({ n: 'hide' }));
await advance(5_000);
ok(passes === beforeHide, `3: inside the gap the change waits (${passes - beforeHide} passes)`);
doc.visibilityState = 'hidden';
doc.dispatchEvent(new Event('visibilitychange'));
await advance(0);
ok(passes === beforeHide + 1, '3: hidden → it goes at once');
doc.visibilityState = 'visible';

// 4: pagehide while the page still reads visible.
await advance(2_000);
const beforeLeave = passes;
localStorage.setItem('aregoland_diag_connection', JSON.stringify({ n: 'leave' }));
await advance(1_000);
win.dispatchEvent(new Event('pagehide'));
await advance(0);
ok(passes === beforeLeave + 1, '4: pagehide → it goes at once');

// 5: quiet page after the gap: the 3 s debounce as before.
await advance(70_000);
const beforeQuiet = passes;
localStorage.setItem('aregoland_diag_connection', JSON.stringify({ n: 'quiet' }));
await advance(2_000);
ok(passes === beforeQuiet, '5: not before the 3 s debounce');
await advance(2_000);
ok(passes === beforeQuiet + 1, '5: and right after it');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
