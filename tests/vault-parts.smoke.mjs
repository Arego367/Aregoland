// The vault keeps every raw value at most 512 characters (5393,
// `0 App Module.md` 0.88).
//
// Apple's WebKit keeps a localStorage value of at most 1 KB in memory and
// reads a longer one from disk on every overwrite or removal, through a
// statement left on its row: the read never ends and the WAL is never
// checkpointed (card 4.126 `ls-wal`; Mac test app 2.45 GB after 16 h). Dense
// characters are 2 bytes each, so a sealed entry above 512 characters lies as
// a head plus parts `<stored name>.<tag>.<n>`, each its own dense value.
//
// Each start is its own instance of the real `local-vault.ts` (an import with
// a query) over one shared store.
//
// Measured mutants (local-vault.ts, putSealed):
//   always one value (no parts)     -> red: no raw value above 512
//   old parts not removed           -> red: overwrite leaves no old parts
//   orphan sweep off                -> red: orphan part dropped
//   no in-place overwrite (5405)    -> red: same-size overwrite fits a nearly full store
// Shipped: tests/mutants/tests/vault-parts.smoke.mjs.patch (always one value).
//
// Runs as:  npx tsx tests/vault-parts.smoke.mjs

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; console.log(`✓ ${m}`); } else { fail++; console.error(`✗ ${m}`); } };

const truth = new Map();
/** While set: the store refuses a write that would take it above this many characters. */
let quota = Infinity;
const size = () => { let n = 0; for (const [k, v] of truth) n += k.length + v.length; return n; };
function makeStorageClass() {
  class FakeStorage {
    getItem(k) { k = String(k); return truth.has(k) ? truth.get(k) : null; }
    setItem(k, v) {
      k = String(k); v = String(v);
      const before = truth.has(k) ? k.length + truth.get(k).length : 0;
      if (size() - before + k.length + v.length > quota) throw new DOMException('full', 'QuotaExceededError');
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
  return { s, r, mod };
}

const longest = () => Math.max(0, ...[...truth].filter(([k]) => k.startsWith('av1.')).map(([, v]) => v.length));
const parts = () => [...truth.keys()].filter((k) => k.startsWith('av1.') && k.length > 14);
const json = (n) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ id: `item-${i}`, text: `Eintrag Nummer ${i} mit Umlauten äöü` })));
const BIG = json(400);
const BIGGER = json(700);

// 1. A big write lies in parts, reads back, and reopens.
const first = await boot();
ok(first.r.state === 'open', `opens (${first.r.state})`);
first.s.setItem('aregoland_big', BIG);
first.s.setItem('aregoland_small', 'klein');
ok(longest() <= 512, `no raw value above 512 (${longest()})`);
ok(parts().length > 10, `the big entry lies in parts (${parts().length})`);
ok(first.s.getItem('aregoland_big') === BIG, 'it reads back this session');
const rawKeys = first.mod.vaultRawKeys();
ok(rawKeys.every((k) => !(k.startsWith('av1.') && k.length > 14)), 'the mirror sees no part');
const bigStored = rawKeys.find((k) => k.startsWith('av1.') && (first.mod.vaultRawGet(k)?.length ?? 0) > 512);
ok(!!bigStored, 'the mirror reads the big entry whole');

// 2. The cost the quota counts is what lies there.
{
  const before = size();
  first.s.setItem('aregoland_cost', BIGGER);
  const grew = size() - before;
  const cost = first.mod.localStoreCost('aregoland_cost', BIGGER);
  ok(cost === grew, `localStoreCost counts the parts (${cost} = ${grew})`);
  first.s.removeItem('aregoland_cost');
  ok(size() === before, 'a removal takes every part');
}

// 3. Overwrites leave no old parts.
{
  const p0 = parts().length;
  first.s.setItem('aregoland_big', BIG.replace('item-1', 'item-X'));
  ok(parts().length === p0, `overwrite big → big leaves no old parts (${parts().length} = ${p0})`);
  first.s.setItem('aregoland_big', 'jetzt klein');
  ok(parts().length === 0, `overwrite big → small leaves no part (${parts().length})`);
  first.s.setItem('aregoland_big', BIG);
}

// 4. A full store refuses like the plain one and keeps the entry before.
{
  const p0 = parts().length;
  quota = size() + 2000;
  let threw = false;
  try { first.s.setItem('aregoland_big', BIGGER); } catch (e) { threw = e?.name === 'QuotaExceededError'; }
  quota = Infinity;
  ok(threw, 'a write that does not fit throws QuotaExceededError');
  ok(first.s.getItem('aregoland_big') === BIG, 'the value before reads on');
  ok(parts().length === p0, `the refused write left no part (${parts().length} = ${p0})`);
}

// 4b. 5405: a store too full for fresh parts beside the old ones still takes
// an overwrite that fits where the old one lay (kind2: 259,880 characters
// with ~230,000 free), over the old parts in place.
{
  const p0 = parts().length;
  const same = BIG.replace('item-2', 'item-Y');
  quota = size() + 2000;
  let threw = null;
  try { first.s.setItem('aregoland_big', same); } catch (e) { threw = e; }
  ok(threw === null, `a same-size overwrite fits a nearly full store (${threw?.name ?? 'stored'})`);
  ok(first.s.getItem('aregoland_big') === same, 'it reads back');
  ok(parts().length === p0, `the old parts were written over, none added (${parts().length} = ${p0})`);
  const grown = same + 'x'.repeat(800);
  quota = size() + 2000;
  threw = null;
  try { first.s.setItem('aregoland_big', grown); } catch (e) { threw = e; }
  ok(threw === null && first.s.getItem('aregoland_big') === grown, 'a slightly longer overwrite fits too');
  quota = size() + 100;
  threw = null;
  try { first.s.setItem('aregoland_big', BIGGER); } catch (e) { threw = e; }
  ok(threw?.name === 'QuotaExceededError', 'what does not fit even in place still throws');
  ok(first.s.getItem('aregoland_big') === grown, 'and the value before reads on');
  quota = Infinity;
  const again = await boot();
  ok(again.r.unreadable === 0 && again.s.getItem('aregoland_big') === grown, 'the next start reads the in-place entry');
  first.s.setItem('aregoland_big', BIG);
}

// 5. The next start reads every entry back.
{
  const next = await boot();
  ok(next.r.state === 'open' && next.r.unreadable === 0, `the next start opens cleanly (${JSON.stringify(next.r)})`);
  ok(next.s.getItem('aregoland_big') === BIG && next.s.getItem('aregoland_small') === 'klein', 'both entries read back');
}

// 6. An entry written whole before 5393 goes into parts at the next start.
{
  const s = (await boot()).mod;
  const stored = s.vaultRawKeys().find((k) => k.startsWith('av1.') && (s.vaultRawGet(k)?.length ?? 0) > 512);
  const whole = s.vaultRawGet(stored);
  for (const k of parts()) truth.delete(k);
  truth.set(stored, whole);
  ok(longest() > 512, 'precondition — one entry lies whole');
  const next = await boot();
  ok(next.r.unreadable === 0 && next.s.getItem('aregoland_big') === BIG, 'the whole entry reads');
  ok(longest() <= 512, `the start put it into parts (${longest()})`);
}

// 7. Orphan parts go a while after the start; parts under an unknown head stay.
{
  const stored = [...truth.keys()].find((k) => k.startsWith('av1.') && k.length === 14);
  const orphan = `${stored}.deadbeef.0`;
  truth.set(orphan, truth.get(parts()[0]));
  const foreign = 'av1.' + 'ࠀ'.repeat(10);
  truth.set(foreign, 'ࠀ瀀瀀瀀'); // not dense of ours: kept
  truth.set(`${foreign}.00000000.0`, 'ࠀࠁ');
  const next = await boot();
  ok(truth.has(orphan), 'an orphan part is not dropped at once (another tab may be writing)');
  await new Promise((r) => setTimeout(r, 10_200));
  ok(!truth.has(orphan), 'the orphan part is dropped after the wait');
  ok(truth.has(`${foreign}.00000000.0`), 'a part under a value the vault cannot place is kept');
  ok(next.s.getItem('aregoland_big') === BIG, 'the entry reads on');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
