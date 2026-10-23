// Check run: a test page says what keeps it busy (3644).
// The elternteil iPhone's page was ended by iOS every few minutes (main thread
// ~90 %, ~0.7 GB) and nothing on the phone can be watched from outside. The
// page measures itself (src/app/lib/testmode/page-load.ts): blocked time per
// window, key-store reads and writes per key, large JSON.parse calls — red
// with these numbers when busy, green when quiet; never a value.
// 3656: a hidden page is not measured — the browser clamps its timers to one
// a second, and grosseltern's idle background tab read 52–80 % blocked.
// 3657: nor is a paused test run — a device job drove the Galaxy (GPS
// permission, screen read out) and its WebView stood 11.9 s still under it.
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
const listeners = new Set();
globalThis.document = {
  visibilityState: 'visible',
  addEventListener: (_e, fn) => listeners.add(fn),
  removeEventListener: (_e, fn) => listeners.delete(fn),
};
function setVisible(v) {
  document.visibilityState = v ? 'visible' : 'hidden';
  for (const fn of listeners) fn();
}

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
let pausedNow = false;
const stop = startPageLoad(async (r) => { sent.push(r); }, () => clock, () => pausedNow);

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

// A hidden window: the browser runs the 200 ms tick once a second — throttled, not busy.
// (From the third report on a window is 300 s long.)
function tickUntilReport(step) { const n = sent.length; while (sent.length === n) { clock += step(); tickFn(); } }
tickUntilReport(() => 200); // the busy loop's last ticks end their window
setVisible(false);
let n = 0;
tickUntilReport(() => { n++; if (n === 121) setVisible(true); return n <= 120 ? 1_000 : 200; }); // hidden 120 s, then quiet
const hiddenWin = sent[3];
ok(hiddenWin && hiddenWin.ok === true, `a hidden, throttled window is green [core] (${hiddenWin?.error ?? 'green'})`);

// Busy while visible, then hidden: red over the visible part, hidden time named.
setVisible(true);
n = 0;
tickUntilReport(() => { n++; if (n === 31) setVisible(false); return n <= 30 ? 1_200 : 1_000; });
const mixed = sent[4];
ok(mixed && mixed.ok === false && /verborgen 26\d s/.test(mixed.error ?? '') && /blockiert 8\d % von 3\d s/.test(mixed.error ?? ''),
  `busy while visible is red, share of the visible time, hidden time named (${mixed?.error?.slice(0, 80)})`);

// A paused run: a device job drives the phone, one tick comes 12 s late — not the page's block.
setVisible(true);
tickUntilReport(() => 200); // the mixed window's hidden ticks end their window
n = 0;
tickUntilReport(() => {
  n++;
  if (n === 10) pausedNow = true;
  if (n === 40) pausedNow = false;
  return n === 20 ? 12_000 : 200;
});
const pausedWin = sent[sent.length - 1];
ok(pausedWin && pausedWin.ok === true, `a window with a long stall while paused is green [core] (${pausedWin?.error ?? 'green'})`);

// Busy again after the pause: red over the unpaused part, paused time named.
pausedNow = true;
n = 0;
tickUntilReport(() => { n++; if (n === 50) pausedNow = false; return n > 50 && n <= 150 ? 1_200 : 200; });
const pausedRed = sent[sent.length - 1];
ok(pausedRed && pausedRed.ok === false && /angehalten 10 s/.test(pausedRed.error ?? ''),
  `busy after the pause is red, paused time named (${pausedRed?.error?.slice(0, 100)})`);

stop();
ok(listeners.size === 0, 'stopping drops the visibility listener');
ok(JSON.parse === realParse && Storage.prototype.getItem.name === 'getItem' && tickFn === null, 'stopping gives everything back');

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log('all green');
process.exit(0);
