// 3835aj — large-file streaming runs on the core (cards module): the running
// SHA-256 and the player's range rules. Before the module stands, the
// synchronous readers give the closed answer (no range, no pieces) and a
// hasher cannot be made; one opened at start waits for the module instead of
// failing, and a player's head ask waits too.
//
//   1 the cards module is not loaded
//   2 parseRangeHeader reads no range while it loads
//   3 chunksForRange gives no pieces while it loads
//   4 a hasher made while it loads is refused (CoreNotReady)
//   5 openSha256Stream, asked before the module, waits and gives the value of "abc"
//   6 once the module stands, the range and the pieces read as they are
//
// MUTANT (tests/mutants/tests/large-stream-wait.smoke.mjs.patch):
// openSha256Stream makes the hasher without waiting → ✗ 5.
//
// Lauf: npx tsx tests/large-stream-wait.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;


const core = await import('../src/app/lib/core/app-core.ts');
const sha = await import('../src/app/lib/sha256-stream.ts');
const stream = await import('../src/app/lib/space-download-stream.ts');

let failed = 0;
const ok = (label, cond) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) failed++; };

ok('1 the cards module is not loaded', !core.cardsReady());
ok('2 no range is read while it loads', stream.parseRangeHeader('bytes=0-99', 1000) === null);
ok('3 no pieces while it loads', stream.chunksForRange(0, 99, 10, 1000).length === 0);
let refused = null;
try { new sha.Sha256Stream(); } catch (e) { refused = e?.name; }
ok(`4 a hasher made while it loads is refused (${refused})`, refused === 'CoreNotReady');
let error = null;
let hex = null;
try { hex = (await sha.openSha256Stream()).update(new TextEncoder().encode('abc')).digestHex(); } catch (e) { error = String(e?.message ?? e); }
ok(`5 an opened hasher waits and gives the value${error ? ` (threw ${error})` : ''}`, hex === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
ok('6 the module stands afterwards', core.cardsReady());
const r = stream.parseRangeHeader('bytes=0-99', 1000);
ok('6 the range reads as it is', r && r.start === 0 && r.end === 99);
ok('6 the pieces read as they are', stream.chunksForRange(0, 99, 10, 1000).length === 10);

console.log(failed ? `\n${failed} failed` : '\nlarge-stream-wait: all green');
process.exit(failed ? 1 : 0);
