// Check run: learned MLS key packages are not rewritten unchanged (4407).
// edge-laptop's page read 97 % blocked; its large writer was the learned pool,
// rewritten on every id handshake although the peer resent the packages it had
// already offered (×16/533k written, 44 parses/1.9M read from the same key).
//
// Runs as:  npx tsx tests/mls-learned-keypackages.smoke.mjs

class Storage {
  constructor() { this.m = new Map(); this.sets = 0; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.sets++; this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
  key(i) { return [...this.m.keys()][i] ?? null; }
  get length() { return this.m.size; }
}
globalThis.Storage = Storage;
globalThis.localStorage = new Storage();

const { storeLearnedKeyPackages, fetchKeyPackageForUser } = await import('../src/app/lib/mls/key-package.ts');
const KEY = 'aregoland_mls_learned_keypackages';
let fails = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) fails++; };
const writes = () => { const n = localStorage.sets; localStorage.sets = 0; return n; };

storeLearnedKeyPackages('dev-a', ['k1', 'k2', 'k3']);
check(writes() === 1, 'a new pool is written');
storeLearnedKeyPackages('dev-a', ['k1', 'k2', 'k3']);
storeLearnedKeyPackages('dev-a', ['k2']);
check(writes() === 0, 'the same packages again write nothing');
storeLearnedKeyPackages('dev-a', ['k2', 'k4']);
check(writes() === 1, 'one new package writes once');
check(JSON.parse(localStorage.getItem(KEY))['dev-a'].join() === 'k1,k2,k3,k4', 'the pool keeps its order');

// Another tab rewrote the key: the next read follows the store, not the memo.
localStorage.setItem(KEY, JSON.stringify({ 'dev-a': ['x9'] })); writes();
check(await fetchKeyPackageForUser('dev-a') === 'x9', 'a foreign write is read afresh');
check(await fetchKeyPackageForUser('dev-a') === null, 'a consumed package is gone');

// A caller that changes what it got back does not change the memo.
storeLearnedKeyPackages('dev-b', ['b1', 'b2']); writes();
check(await fetchKeyPackageForUser('dev-b') === 'b1', 'FIFO'); writes();
storeLearnedKeyPackages('dev-b', ['b2']);
check(writes() === 0, 'after a take, the remaining pool is known unchanged');
check(await fetchKeyPackageForUser('dev-b') === 'b2', 'the rest is still there');

if (fails) { console.log(`${fails} failed`); process.exit(1); }
console.log('all green');
