// A removal takes the copies the migration could not move yet (3199a,
// `0 App Module.md` 0.88).
//
// While the store is full, the migration into the vault cannot place a large
// plaintext entry: its sealed copy goes to the transit store (IndexedDB), the
// sealed write fails again, and the plaintext goes back under its own name.
// The header stays `migrated.local = false`; the entry is readable this session
// from the view. Before 3199a, the app removing that entry removed only the
// sealed name — the plaintext and the transit copy stayed, and the next start
// with room put the removed value back. `clear()` likewise left the transit
// copy. Now `dropUnmoved` takes both, and `clear()` empties transit.
//
// Each start is its own instance of the real `local-vault.ts` (an import with a
// query) on its own `Storage` class over one shared store; the transit store is
// a minimal in-memory IndexedDB that outlives the instances, as the browser's
// does.
//
// Measured mutants (local-vault.ts, dropUnmoved):
//   the plaintext removal off  -> red: removal (plaintext comes back)
//   the transit removal off    -> red: removal (transit copy comes back)
//   transitClear() off in clear -> red: clear
// Shipped: tests/mutants/tests/vault-unmoved-removal.smoke.mjs.patch (transit removal off).
//
// Runs as:  npx tsx tests/vault-unmoved-removal.smoke.mjs

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log(`✓ ${m}`); } else { fail++; console.error(`✗ ${m}`); } };
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

// ── The transit store: just what local-vault.ts asks of IndexedDB ───────────
const idb = new Map();
globalThis.indexedDB = {
  open() {
    const req = {};
    setTimeout(() => {
      req.result = {
        transaction() {
          const tx = {};
          const run = (fn) => ({ result: fn() });
          tx.objectStore = () => ({
            put: (v, k) => run(() => { idb.set(k, v); return k; }),
            delete: (k) => run(() => { idb.delete(k); }),
            clear: () => run(() => { idb.clear(); }),
            getAllKeys: () => run(() => [...idb.keys()]),
            getAll: () => run(() => [...idb.values()]),
          });
          setTimeout(() => tx.oncomplete?.(), 0);
          return tx;
        },
        close() {},
      };
      req.onsuccess?.();
    }, 0);
    return req;
  },
};

// ── The page's store: shared truth, a quota rule while `tight` ──────────────
const truth = new Map();
let tight = false;
// Random, so a sealed copy cannot come out smaller than the plaintext.
const BIG = Array.from(crypto.getRandomValues(new Uint8Array(1500)), (b) => b.toString(16).padStart(2, '0')).join('');
function makeStorageClass() {
  class FakeStorage {
    getItem(k) { k = String(k); return truth.has(k) ? truth.get(k) : null; }
    setItem(k, v) {
      k = String(k); v = String(v);
      // Full: a sealed copy of the big entry does not fit, everything small does.
      // (Sealed values are packed, ~1600 chars for the 3000 here; since 5393 the
      // vault lays them down in parts of at most 512, under `av1.<name>.<tag>.<n>`.)
      if (tight && k.startsWith('av1.') && (v.length > 1000 || k.length > 14)) {
        throw new DOMException('full', 'QuotaExceededError');
      }
      truth.set(k, v);
    }
    removeItem(k) { truth.delete(String(k)); }
    clear() { truth.clear(); }
    key(i) { return [...truth.keys()][i] ?? null; }
  }
  Object.defineProperty(FakeStorage.prototype, 'length', { configurable: true, enumerable: true, get() { return truth.size; } });
  return FakeStorage;
}
Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true, writable: true });

let instance = 0;
/** One start: a fresh Storage class (its natives unpatched), a fresh vault module. */
async function boot() {
  const S = makeStorageClass();
  globalThis.Storage = S;
  const s = new S();
  const win = new EventTarget();
  win.localStorage = s;
  globalThis.window = win;
  globalThis.localStorage = s;
  const mod = await import(`../src/app/lib/vault/local-vault.ts?start=${++instance}`);
  const r = await mod.openDeviceVault();
  return { s, r };
}

async function stuckMigration(label) {
  truth.clear(); idb.clear();
  truth.set('aregoland_small', 'klein');
  truth.set('aregoland_big', BIG);
  tight = true;
  const first = await boot();
  ok(first.r.state === 'open', `${label}: the first start opens (${first.r.state})`);
  ok(truth.get('aregoland_big') === BIG, `${label}: precondition — the big entry stayed plaintext`);
  ok(idb.size === 1, `${label}: precondition — its sealed copy lies in transit (${idb.size})`);
  ok(first.s.getItem('aregoland_big') === BIG, `${label}: it reads this session`);
  return first.s;
}

// 1. The app removes the unmoved entry; the next start (with room) must not bring it back.
{
  const s = await stuckMigration('removal');
  s.removeItem('aregoland_big');
  await tick();
  ok(s.getItem('aregoland_big') === null, 'removal: gone this session');
  tight = false;
  const next = await boot();
  ok(next.r.state === 'open', `removal: the next start opens (${next.r.state})`);
  ok(next.s.getItem('aregoland_big') === null, 'removal: the removed value does not come back at the next start');
  ok(next.s.getItem('aregoland_small') === 'klein', 'removal: the other entry reads back');
}

// 2. The app clears the store; the transit copy goes too.
{
  const s = await stuckMigration('clear');
  s.clear();
  await tick();
  tight = false;
  const next = await boot();
  ok(next.r.state === 'open', `clear: the next start opens (${next.r.state})`);
  ok(next.s.getItem('aregoland_big') === null, 'clear: the cleared value does not come back at the next start');
  ok(idb.size === 0, `clear: transit is empty (${idb.size})`);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
