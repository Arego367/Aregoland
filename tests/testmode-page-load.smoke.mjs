// Check run: a test page says what keeps it busy (3644).
// The elternteil iPhone's page was ended by iOS every few minutes (main thread
// ~90 %, ~0.7 GB) and nothing on the phone can be watched from outside. The
// page measures itself (src/app/lib/testmode/page-load.ts): blocked time per
// window, key-store reads and writes per key, large JSON.parse calls — red
// with these numbers when busy, green when quiet; never a value.
//
// Runs as:  npx tsx tests/testmode-page-load.smoke.mjs

class Storage {
  constructor() { this.m = new Map(); }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; }
  setItem(k, v) { this.m.set(k, String(v)); }
  removeItem(k) { this.m.delete(k); }
  key(i) { return [...this.m.keys()][i] ?? null; }
  get length() { return this.m.size; }
}
globalThis.Storage = Storage;
globalThis.localStorage = new Storage();
globalThis.window = globalThis;

let clock = 1_000_000;
let tickFn = null;
globalThis.setInterval = (fn) => { tickFn = fn; return 1; };
globalThis.clearInterval = () => { tickFn = null; };

const { startPageLoad, PAGE_LOAD_REPORT_AT_MS } = await import('../src/app/lib/testmode/page-load.ts');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const sent = [];
const realParse = JSON.parse;
const stop = startPageLoad(async (r) => { sent.push(r); }, () => clock);

// A quiet first window: every tick on time.
const big = JSON.stringify({ x: 'v'.repeat(50_000) });
localStorage.setItem('aregoland_sync_tombstones', big);
for (let t = 0; t < PAGE_LOAD_REPORT_AT_MS[0] / 200; t++) { clock += 200; tickFn(); }
ok(sent.length === 1 && sent[0].scenario === 'connection.page-load' && sent[0].ok === true, 'a quiet window is green');

// A busy second window: the store read and parsed over and over, ticks late.
for (let t = 0; t < 60; t++) {
  for (let i = 0; i < 10; i++) JSON.parse(localStorage.getItem('aregoland_sync_tombstones'));
  clock += 1_200; // 1 s late each tick
  tickFn();
}
const red = sent[1];
ok(red && red.ok === false && red.failedStep === 'main-thread', 'a busy window is red [core]');
ok(/blockiert \d+ %/.test(red?.error ?? '') && /längster Block 1\.0 s/.test(red?.error ?? ''), 'it names the blocked share and the longest block');
const reads = Number(/sync_tombstones×(\d+)\//.exec(red?.error ?? '')?.[1] ?? 0);
ok(reads >= 400, `it names the key read over and over, with its count (${reads}) [core]`);
ok(new RegExp(`große JSON\\.parse: ${reads}×`).test(red?.error ?? ''), 'it counts the large parses');
ok(!(red?.error ?? '').includes('vvvv'), 'never a value');
ok((red?.error ?? '').length <= 500, 'the text fits the server (500)');
ok(/^[a-z]+\.[a-z0-9-]{1,60}$/.test(red?.scenario ?? '') && red?.sections?.[0] === '0.130', 'the server takes the id and section');

stop();
ok(JSON.parse === realParse && Storage.prototype.getItem.name === 'getItem' && tickFn === null, 'stopping gives everything back');

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log('all green');
process.exit(0);
