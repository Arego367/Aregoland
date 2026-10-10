// Guard: two tabs creating the device vault at once without Web Locks
// (3204, audit P1-4, `0 App Module.md` 0.88 „Opening at boot").
//
// Without `navigator.locks` (Safari < 15.4, older WebViews) two tabs could both
// find no header, each create a data key, and the later header write won; what
// the other tab sealed from then on stayed unreadable for good. The vault now
// checks for a header right before it writes its own, and reads it back once
// the other tab's write could have arrived; on a foreign id it opens that one.
//
// Each tab is its own instance of the real `local-vault.ts` (an import with a
// query is a separate module), on its own `Storage` over one shared store. The
// store models the browser's: a write lands in the shared store at once and in
// the writing tab's copy, and reaches the other tabs' copies only after a delay
// (`lag`), as the browser's storage process does. A third instance then opens
// the store as the next start would: every value must read back, and nothing
// may be sealed under a key no header holds.
//
// Measured mutants (local-vault.ts):
//   the read-back in openLocked off (`if (!raced && …)` → `if (false)`)
//                                       -> red: lagging tabs (unreadable 3)
//   the read-back AND the pre-write header check off
//                                       -> red: both cases
//   only the pre-write check off        -> green: the read-back covers it here;
//                                          the check spares the wait and the undo
//
// Runs as:  npx tsx tests/vault-fresh-race.smoke.mjs

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log(`✓ ${m}`); } else { fail++; console.error(`✗ ${m}`); } };

/** The browser's storage process: one truth, one copy per tab. */
class Origin {
  constructor(lag) { this.lag = lag; this.truth = new Map(); this.tabs = new Set(); }
  push(from, k) {
    for (const tab of this.tabs) {
      if (tab === from) continue;
      const apply = () => { if (this.truth.has(k)) tab._m.set(k, this.truth.get(k)); else tab._m.delete(k); };
      if (this.lag === 0) apply(); else setTimeout(apply, this.lag);
    }
  }
}

const origins = new WeakMap();
class FakeStorage {
  constructor(origin) {
    this._m = new Map(origin.truth);
    origins.set(this, origin);
    origin.tabs.add(this);
  }
  getItem(k) { k = String(k); return this._m.has(k) ? this._m.get(k) : null; }
  setItem(k, v) {
    k = String(k); v = String(v);
    const o = origins.get(this);
    this._m.set(k, v); o.truth.set(k, v); o.push(this, k);
  }
  removeItem(k) {
    k = String(k);
    const o = origins.get(this);
    this._m.delete(k); o.truth.delete(k); o.push(this, k);
  }
  clear() { for (const k of [...this._m.keys()]) this.removeItem(k); }
  key(i) { return [...this._m.keys()][i] ?? null; }
}
Object.defineProperty(FakeStorage.prototype, 'length', { configurable: true, enumerable: true, get() { return this._m.size; } });
globalThis.Storage = FakeStorage;
const win = new EventTarget();
globalThis.window = win;
// No `navigator.locks`, no IndexedDB: the engine this case is about.
Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true, writable: true });

const { VAULT_HEADER_KEY, parseHeader } = await import('../src/app/lib/vault/header.ts');
let instance = 0;
const vaultModule = () => import(`../src/app/lib/vault/local-vault.ts?tab=${++instance}`);

const SEED = {
  aregoland_identity: JSON.stringify({ name: 'Jürgen', d: 'MARKER-PRIVATE' }),
  aregoland_contacts: JSON.stringify([{ id: 'c1', name: 'Anna' }]),
  aregoland_msg_room: JSON.stringify([{ text: 'Hallo' }]),
};

/** Open one tab: its own module, its own Storage, captured as the page's store. */
function openTab(mod, origin) {
  const s = new FakeStorage(origin);
  win.localStorage = s; globalThis.localStorage = s;
  return { s, result: mod.openDeviceVault() };
}

async function race(lag, label) {
  const origin = new Origin(lag);
  for (const [k, v] of Object.entries(SEED)) origin.truth.set(k, v);
  // Both tabs start in the same turn, before either has an answer.
  const [modA, modB, modNext] = await Promise.all([vaultModule(), vaultModule(), vaultModule()]);
  const a = openTab(modA, origin);
  const b = openTab(modB, origin);
  const [ra, rb] = await Promise.all([a.result, b.result]);
  ok(ra.state === 'open' && rb.state === 'open', `${label}: both tabs open (${ra.state}, ${rb.state})`);
  // Let every write reach every tab.
  await new Promise((r) => setTimeout(r, lag * 4 + 20));

  const header = parseHeader(origin.truth.get(VAULT_HEADER_KEY) ?? null);
  ok(header && header !== 'invalid', `${label}: one readable header in the store`);

  // The next start, on the store as it now lies.
  const next = openTab(modNext, origin);
  const r = await next.result;
  ok(r.state === 'open', `${label}: the next start opens (${r.state})`);
  ok(r.unreadable === 0, `${label}: nothing sealed under a lost key (unreadable ${r.unreadable})`);
  for (const [k, v] of Object.entries(SEED)) {
    ok(next.s.getItem(k) === v, `${label}: ${k} reads back`);
  }
  ok(![...origin.truth.keys()].some((k) => k in SEED), `${label}: no plaintext left in the store`);
  origin.tabs.clear();
}

await race(0, 'instant tabs');
await race(40, 'lagging tabs');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
