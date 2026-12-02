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
// 3703: nor the browser's whole-second timer steps — WebKit on the Mac aligns
// nested timers on a still page (safari-mac drift 6 ms → ~1.1 s at 17:39 on
// the same page), so each tick is armed from a message task, never from the
// timer's own callback.
// 3772: nor the Mac's ten-second timer holds — grosseltern and safari-mac read
// blocks of ~10/20/30/42/55 s on visible, quiet pages. Where a worker pulses,
// the block is how long its pulses waited in the page's queue, not how late
// the tick came.
// 3776: the kind Galaxy read 347 large parses of 180 M characters in a start
// minute while its key reads came to ~15 M — each large parse now says where
// its text came from: the key it was read from, else the code that parsed it.
// 3784: freund's PC parsed 63 M characters of shell answers (`<anonymous>`) and
// read one 60.0 s block on an otherwise quiet page — a shell answer is named
// by its command, and where the browser reports long tasks, they are the block.
// 3796b: safari-mac still wrote one conversation 110–113 times in some start
// minutes, each a changed text — a large write names the code that wrote it,
// past the store's own module (3796d).
// 4402: chrome-laptop read 25 % blocked for 20 minutes after a build switch,
// its longest scripts the measure's own tick (×27/22.8s) — a body of a few
// reads. A tick whose own body ran long and the heap's largest size are named.
// 3852: grosseltern (the Apple shell's test app on the Mac, its worker on time)
// read 10/20 s blocks „with“ 15–443 accesses — counted up to the next pulse on
// time, the catch-up included. A block says its first pulse's wait and the
// accesses before that pulse was taken; the Apple shell's answers (the shim's
// `settle`, a user script) are named by their command.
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

const { startPageLoad, unalignedTicker, parseCaller, writeCaller, deepStack, PAGE_LOAD_REPORT_AT_MS } = await import('../src/app/lib/testmode/page-load.ts');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

// The tick: every round armed from a message task (nesting level 0), never inside the timer callback.
{
  const realSetTimeout = globalThis.setTimeout, realClearTimeout = globalThis.clearTimeout;
  const armed = [];
  let inTimer = false;
  globalThis.setTimeout = (fn, ms) => { armed.push({ fn, ms, fromTimer: inTimer }); return armed.length; };
  globalThis.clearTimeout = () => {};
  const hop = () => new Promise((r) => setImmediate(r));
  let rounds = 0;
  const stopT = unalignedTicker(() => { rounds++; }, 200);
  await hop();
  for (let i = 0; i < 3; i++) {
    const t = armed[armed.length - 1];
    inTimer = true; t.fn(); inTimer = false;
    await hop();
  }
  ok(rounds === 3 && armed.length === 4 && armed.every((a) => a.ms === 200), `the tick runs round after round (${rounds} rounds, ${armed.length} armed)`);
  ok(armed.every((a) => !a.fromTimer), 'no round is armed inside the timer callback — WebKit would align it to whole seconds [core]');
  stopT();
  armed[armed.length - 1].fn();
  await hop();
  ok(rounds === 3 && armed.length === 4, 'stopping ends the tick');
  globalThis.setTimeout = realSetTimeout; globalThis.clearTimeout = realClearTimeout;
}

// The window checks below drive the tick by hand: without MessageChannel it is a plain interval.
globalThis.MessageChannel = undefined;
let clock = 1_000_000;
let tickFn = null;
globalThis.setInterval = (fn) => { tickFn = fn; return 1; };
globalThis.clearInterval = () => { tickFn = null; };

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
ok(new RegExp(`große JSON\\.parse: \\d+×/[\\d.]+[kM] aus sync_tombstones×${reads}/`).test(red?.error ?? ''),
  `a parse of a text just read is named by its key [core] (${/aus .*/.exec(red?.error ?? '')?.[0]})`);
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

// 3776: a parse of a text that came from elsewhere names the code that parsed it.
function parseFromWire(text) { return JSON.parse(text); }
tickUntilReport(() => 200);
{
  const wire = JSON.stringify({ kind: 'reply', value: 'w'.repeat(60_000) });
  localStorage.setItem('aregoland_msg_room-with-a-long-name-of-its-own:and-a-second-part', JSON.stringify({ y: 'q'.repeat(30_000) }));
  localStorage.setItem('aregoland_device_sync_outbox_with_a_long_name', JSON.stringify({ y: 'q'.repeat(20_000) }));
  n = 0;
  tickUntilReport(() => {
    n++;
    for (let i = 0; i < 3; i++) parseFromWire(wire);
    JSON.parse(localStorage.getItem('aregoland_msg_room-with-a-long-name-of-its-own:and-a-second-part'));
    JSON.parse(localStorage.getItem('aregoland_device_sync_outbox_with_a_long_name'));
    localStorage.setItem(`aregoland_written_key_with_a_long_name_${n % 5}`, 'z'.repeat(12_000));
    return 1_200;
  });
  const fromWin = sent[sent.length - 1];
  const err = fromWin?.error ?? '';
  ok(fromWin?.ok === false && /aus parseFromWire testmode-page-load\.smoke\.mjs:\d+:\d+×\d+\//.test(err),
    `a parse of a text from elsewhere names its caller [core] (${/aus .*/.exec(err)?.[0]?.slice(0, 120)})`);
  ok(err.length <= 500 && /aus .*×/.test(err), `with long names the lists shrink to fit the server (${err.length}: ${err})`);
  ok(!err.includes('www') && !err.includes('qqq'), 'never a value, not from the wire either');
}

// 3796b: a large write names the three frames above the store — door, saver, the one calling it.
function doorWrite(key, value) { localStorage.setItem(key, value); }
function saveConversation(value) { doorWrite('aregoland_msg_conversation', value); }
function applyMirrored(i) { saveConversation(JSON.stringify({ n: i, t: 'm'.repeat(40_000) })); }
tickUntilReport(() => 200);
{
  n = 0;
  tickUntilReport(() => { n++; applyMirrored(n); localStorage.setItem('aregoland_small', 'tiny'); return 1_200; });
  const err = sent[sent.length - 1]?.error ?? '';
  ok(/große Schreiber: doorWrite testmode-page-load\.smoke\.mjs:\d+:\d+ ← saveConversation testmode-page-load\.smoke\.mjs:\d+:\d+ ← applyMirrored testmode-page-load\.smoke\.mjs:\d+:\d+(?: ← [^×;]+)?×\d+\//.test(err),
    `a large write names the code that wrote it, past door and saver [core] (${/große Schreiber: [^;]*/.exec(err)?.[0]?.slice(0, 160)})`);
  ok(!/Schreiber:[^;]*small/.test(err) && !err.includes('mmm'), 'a small write is not named, and never a value');
  ok(err.length <= 500, `the text still fits the server (${err.length})`);
}

// 5700: a key read hundreds of times in a window names the code that read it.
function readQueue() { return localStorage.getItem('aregoland_delivery_queue'); }
function catchUpOne() { return readQueue(); }
tickUntilReport(() => 200);
{
  localStorage.setItem('aregoland_delivery_queue', JSON.stringify({ y: 'd'.repeat(30_000) }));
  localStorage.setItem('aregoland_rarely', JSON.stringify({ y: 'r'.repeat(5_000) }));
  n = 0;
  tickUntilReport(() => { n++; for (let i = 0; i < 10; i++) catchUpOne(); localStorage.getItem('aregoland_rarely'); return 1_200; });
  const err = sent[sent.length - 1]?.error ?? '';
  ok(/gelesen: delivery_queue×\d+\/[^;]*\(von readQueue testmode-page-load\.smoke\.mjs:\d+:\d+ ← catchUpOne testmode-page-load\.smoke\.mjs:\d+:\d+/.test(err),
    `a key read often names the code reading it [core] (${/gelesen: [^;]*/.exec(err)?.[0]?.slice(0, 200)})`);
  ok(!/von [^)]*rarely/.test(err) && !err.includes('ddd'), 'a key read seldom is not named, and never a value');
  ok(err.length <= 500, `the text still fits the server (${err.length})`);
}
tickUntilReport(() => 200);
{
  const quiet = sent[sent.length - 1];
  ok(quiet?.ok === true, 'a quiet window after it is green (the reader is per window)');
}
// 3796d: safari-mac named `be vorstart ← Un vorstart ← z0 unterbau` — the store's door twice and
// `saveHistory`, never its caller. The store's module (the first frame's file) is skipped.
ok(writeCaller('setItem@http://x/assets/p.js:1:2\nbe@http://x/assets/vorstart-A.js:2:30455\nUn@http://x/assets/vorstart-A.js:2:30794\nz0@http://x/assets/unterbau-B.js:1449:23952\nmerge@http://x/assets/unterbau-B.js:3:30\napply@http://x/assets/m-C.js:4:40\nouter@http://x/assets/o.js:5:50')
  === 'z0 unterbau-B.js:1449:23952 ← merge unterbau-B.js:3:30 ← apply m-C.js:4:40', 'WebKit stack: three frames above the store\'s own module, nearest first [core]');
ok(writeCaller('Error\n    at Storage.setItem (p.js:1:2)\n    at Ze (http://h/assets/i-Q.js:1:5)') === 'Ze i-Q.js:1:5' && writeCaller(undefined) === '?',
  'only the store\'s frames: those there are; none → ?');
// 4030: a stack wholly in one chunk names five frames, so the caller of the saver shows.
ok(writeCaller('Error\n    at Storage.setItem (p.js:1:2)\n    at hj (http://h/assets/u-Q.js:43:1)\n    at La (http://h/assets/u-Q.js:43:2)\n    at ot (http://h/assets/u-Q.js:1449:3)\n    at rm (http://h/assets/u-Q.js:1449:4)\n    at pump (http://h/assets/u-Q.js:1449:5)\n    at deep (http://h/assets/u-Q.js:1449:6)')
  === 'hj u-Q.js:43:1 ← La u-Q.js:43:2 ← ot u-Q.js:1449:3 ← rm u-Q.js:1449:4 ← pump u-Q.js:1449:5', 'a stack in one chunk: its first five frames');

// 4304: freund named „put core ← core ← W core" three times — a write the core made. The frames
// past the core's chunk (wasm frames do not parse) name the code that had it write.
const coreWrite = 'Error\n    at Storage.setItem (http://h/assets/p.js:1:2)\n    at $n (http://h/assets/vorstart-A.js:2:5)'
  + '\n    at put (http://h/assets/aregoland-core-BBHF.js:2:39913)\n    at http://h/assets/aregoland-core-BBHF.js:2:29472'
  + '\n    at W (http://h/assets/aregoland-core-BBHF.js:2:34382)\n    at aregoland_core_bg.wasm.act (wasm://wasm/aregoland_core_bg-1a2b:wasm-function[812]:0x1f2e3)'
  + '\n    at vt (http://h/assets/aregoland-core-BBHF.js:2:41700)\n    at saveHistory (http://h/assets/chats-C.js:3:100)'
  + '\n    at sendText (http://h/assets/script-roles-D.js:9:9)\n    at answerTexts (http://h/assets/script-roles-D.js:9:50)\n    at outer (http://h/assets/o.js:1:1)';
ok(writeCaller(coreWrite) === 'Kern ← saveHistory chats-C.js:3:100 ← sendText script-roles-D.js:9:9 ← answerTexts script-roles-D.js:9:50',
  'a write the core made: „Kern" and the three frames past the core [core]');
ok(writeCaller('Error\n    at Storage.setItem (p.js:1:2)\n    at $n (http://h/assets/v-A.js:2:5)\n    at put (http://h/assets/aregoland-core-X.js:2:1)\n    at W (http://h/assets/aregoland-core-X.js:2:2)')
  === 'put aregoland-core-X.js:2:1 ← W aregoland-core-X.js:2:2', 'a stack that ends inside the core names the core frames there are');
ok(parseCaller('Error\n    at JSON.parse (http://h/assets/page-load-A.js:1:2)\n    at Z (http://h/assets/aregoland-core-X.js:2:41552)\n    at loadHistory (http://h/assets/aregoland-core-X.js:2:900)\n    at historyWith (http://h/assets/script-roles-D.js:9:3)')
  === 'Z aregoland-core-X.js:2:41552 ← historyWith script-roles-D.js:9:3', 'a parse in the core\'s query wrapper also names who asked the core [core]');
{
  // deepStack reads like `new Error().stack` at its caller: its own frame is out, and it reaches past 10.
  function named() { return deepStack(); }
  const nest = (k) => (k === 0 ? named() : nest(k - 1));
  const shallow = named();
  ok(/named/.test(shallow.split('\n')[1] ?? '') && !/deepStack/.test(shallow), 'deepStack: the caller\'s frame first, its own frame taken out [core]');
  const deep = nest(30);
  ok(deep.split('\n').filter((l) => /^\s*at /.test(l)).length > 25, 'deepStack: deeper than the engine\'s 10 frames [core]');
  ok(Error.stackTraceLimit === 10, 'deepStack: the engine\'s limit is put back');
}

// The caller as each engine writes its stack.
ok(parseCaller('Error\n    at JSON.parse (http://tauri.localhost/assets/page-load-AbC.js:1:200)\n    at Ge (http://tauri.localhost/assets/hintergrund-Xy_9.js?v=1:1:34567)')
  === 'Ge hintergrund-Xy_9.js:1:34567', 'V8 stack: function, file, line, column');
ok(parseCaller('parse@http://x/assets/a.js:1:2\nsettle@http://tauri.localhost/assets/b-Q.js:43:17\n') === 'settle b-Q.js:43:17',
  'WebKit stack: function@file:line:column');
ok(parseCaller('Error\n    at JSON.parse (x.js:1:2)\n    at http://h/assets/unterbau-Q.js:1:99') === 'unterbau-Q.js:1:99', 'a frame without a function');
ok(parseCaller(undefined) === '?' && parseCaller('Error\n    at x (a.js:1:2)') === '?', 'no caller frame → ?');

stop();
ok(listeners.size === 0, 'stopping drops the visibility listener');
ok(JSON.parse === realParse && Storage.prototype.getItem.name === 'getItem' && tickFn === null, 'stopping gives everything back');

// 3772: the pulse measures the block. A page whose timers are held takes every pulse at once.
{
  let onPulse = null;
  let pulseStopped = false;
  const sentP = [];
  const stopP = startPageLoad(async (r) => { sentP.push(r); }, () => clock, () => false,
    (fn) => { onPulse = fn; return () => { pulseStopped = true; }; });
  const pulseTick = (late, taken) => {
    // `late` ms pass in 200 ms pulses; `taken` says when the page takes each one.
    const from = clock;
    for (let at = from + 200; at <= from + late; at += 200) { clock = at; if (taken === 'atOnce') onPulse(at); }
    if (taken === 'atEnd') for (let at = from + 200; at <= from + late; at += 200) onPulse(at);
    tickFn();
  };
  // Held: the tick comes 10 s late every ~30 s, the pulses were taken on time.
  let k = 0;
  while (sentP.length === 0) { k++; pulseTick(k % 150 === 0 ? 10_000 : 200, 'atOnce'); }
  ok(sentP[0].ok === true, `a held page that takes every pulse is green [core] (${sentP[0].error ?? 'green'})`);
  // Busy: the pulses of 10 s waited and are taken together at its end.
  k = 0;
  while (sentP.length === 1) { k++; pulseTick(k === 20 ? 10_000 : 200, k === 20 ? 'atEnd' : 'atOnce'); }
  const busyP = sentP[1];
  ok(busyP.ok === false && /längster Block 9\.8 s/.test(busyP.error ?? '') && /blockiert 16 % von 6\d s/.test(busyP.error ?? ''),
    `pulses that waited are one block, counted once [core] (${busyP.error?.slice(0, 80)})`);
  stopP();
  ok(pulseStopped, 'stopping ends the pulse');
}

// 3794: safari-mac still read 10/20/30.5/43.5 s blocks with the pulse on
// quiet pages. The worker says how late its own pulse came: a block it was
// held across is the system's, named as held; a busy block counts what the
// page did inside it.
{
  let onPulse = null;
  const sentH = [];
  const stopH = startPageLoad(async (r) => { sentH.push(r); }, () => clock, () => false,
    (fn) => { onPulse = fn; return () => {}; });
  // A pulse every 200 ms on time; `hold` ms once: the pulse sent before it is
  // taken after it, the next one comes that late on the worker's own clock.
  const step = (hold) => {
    const sent = clock + 200;
    clock = sent + hold;
    onPulse(sent, 200);
    if (hold > 0) { clock += 200; onPulse(clock, hold + 200); }
    tickFn();
  };
  let k = 0;
  while (sentH.length === 0) { k++; step(k === 40 || k === 120 ? 30_000 : 0); }
  ok(sentH[0].ok === true, `a block the worker was held across is the system's, not the page's [core] (${sentH[0].error ?? 'green'})`);
  // Held inside the run: the worker's stalled pulse is among the waiting ones.
  k = 0;
  while (sentH.length === 1) {
    k++;
    if (k === 30) { const s0 = clock + 200; clock = s0 + 20_000; onPulse(s0, 200); onPulse(clock - 100, 19_900); clock += 200; onPulse(clock, 200); tickFn(); }
    else step(0);
  }
  ok(sentH[1].ok === true, `a stalled pulse inside the run makes it held too (${sentH[1].error ?? 'green'})`);
  // Busy: the worker kept time, the page read the store inside the block.
  k = 0;
  while (sentH.length === 2) {
    k++;
    if (k === 20) {
      const s0 = clock + 200;
      for (let i = 0; i < 7; i++) localStorage.getItem('x');
      clock = s0 + 12_000;
      for (let at = s0; at < clock; at += 200) onPulse(at, 200);
      step(0);
    } else step(0);
  }
  ok(sentH[2].ok === false && /längster Block 12\.0 s, darin 7 Zugriffe; erster Puls wartete 12\.0 s, bis dahin 7 Zugriffe/.test(sentH[2].error ?? ''),
    `a busy block says what the page did inside it [core] (${sentH[2].error?.slice(0, 120)})`);
  // 3852: still for 10 s with the worker on time, then the queued work runs
  // between the waiting pulses — none of it before the first was taken.
  k = 0;
  while (sentH.length === 3) {
    k++;
    if (k === 20) {
      const s0 = clock + 200;
      clock = s0 + 10_000;
      for (let at = s0; at < clock; at += 200) {
        onPulse(at, 200);
        for (let i = 0; i < 3; i++) localStorage.getItem('x');
      }
      step(0);
    } else step(0);
  }
  ok(/längster Block 10\.0 s, darin 150 Zugriffe; erster Puls wartete 10\.0 s, bis dahin 0 Zugriffe/.test(sentH[3].error ?? ''),
    `a still block's catch-up does not count as before its first pulse [core] (${sentH[3].error?.slice(0, 120)})`);
  stopH();
}

// 3784: where the browser reports long tasks, they are the block — a held page
// whose pulses all waited 60 s has none and stays green; real work is red.
{
  let onPulse = null;
  let onTask = null;
  const sentT = [];
  const stopT = startPageLoad(async (r) => { sentT.push(r); }, () => clock, () => false,
    (fn) => { onPulse = fn; return () => {}; },
    (fn) => { onTask = fn; return () => { onTask = null; }; });
  ok(onPulse === null, 'with long tasks the pulse does not run');
  let k = 0;
  while (sentT.length === 0) {
    k++;
    // Held 60 s: the tick comes that late too, and no long task.
    clock += k === 50 ? 60_000 : 200;
    tickFn();
  }
  ok(sentT[0].ok === true, `a held page without a long task is green [core] (${sentT[0].error ?? 'green'})`);
  k = 0;
  while (sentT.length === 1) { k++; if (k === 20) onTask(4_000); clock += k === 20 ? 4_000 : 200; tickFn(); }
  ok(sentT[1].ok === false && /längster Block 4\.0 s/.test(sentT[1].error ?? ''),
    `a long task is the block [core] (${sentT[1].error?.slice(0, 80)})`);
  stopT();
  ok(onTask === null, 'stopping ends the long-task reports');
}

// 3784: a shell answer is parsed in a script the shell runs (`<anonymous>`) —
// it is named by the command still waiting for it.
{
  const answers = [];
  const shellInvoke = (cmd) => new Promise((resolve) => answers.push({ cmd, resolve }));
  globalThis.__TAURI_INTERNALS__ = { invoke: shellInvoke };
  const sentS = [];
  const stopS = startPageLoad(async (r) => { sentS.push(r); }, () => clock, () => false, () => null, () => null);
  const sealed = 's'.repeat(80_000);
  // What the shell runs to hand an answer back: `runCallback(<id>, JSON.parse('…'))`.
  const { runInThisContext } = await import('node:vm');
  const runCallback = runInThisContext('(function (text) { return JSON.parse(text); })', { filename: '<anonymous>' });
  let k = 0;
  while (sentS.length === 0) {
    k++;
    const p = globalThis.__TAURI_INTERNALS__.invoke('plugin:aregolandnative|mirror_seal', { dataB64: 'x' });
    const a = answers.pop();
    runCallback(JSON.stringify({ dataB64: sealed }));
    a.resolve(null);
    await p;
    clock += k % 10 === 0 ? 1_500 : 200;
    tickFn();
  }
  const err = sentS[0].error ?? '';
  ok(/aus Hülle mirror_seal×\d+\//.test(err), `a shell answer is named by its command [core] (${/aus .*/.exec(err)?.[0]?.slice(0, 80)})`);
  ok(!err.includes('sss'), 'never the answer itself');
  stopS();
  ok(globalThis.__TAURI_INTERNALS__.invoke === shellInvoke, 'stopping gives the shell its invoke back');
  delete globalThis.__TAURI_INTERNALS__;
}

// 3852: the Apple shell — the shim's internals are frozen, its `settle` (a user
// script) parses the answer `postMessage` handed back; named by its command.
{
  class UserMessageHandler {}
  const nativePost = function postMessage(wire) {
    const id = JSON.parse(wire).id;
    return Promise.resolve(JSON.stringify({ value: { dataB64: 'q'.repeat(80_000) }, ok: true, id, kind: 'reply' }));
  };
  UserMessageHandler.prototype.postMessage = nativePost;
  globalThis.webkit = { messageHandlers: { aregolandIpc: new UserMessageHandler() } };
  const { runInThisContext } = await import('node:vm');
  const shimInvoke = runInThisContext(`(function (cmd) {
    var wire = JSON.stringify({ id: 7, cmd: cmd, args: {} });
    return window.webkit.messageHandlers.aregolandIpc.postMessage(wire).then(function settle(raw) { return JSON.parse(raw); });
  })`, { filename: 'user-script:1' });
  const sentA = [];
  const stopA = startPageLoad(async (r) => { sentA.push(r); }, () => clock, () => false, () => null, () => null);
  let k = 0;
  while (sentA.length === 0) {
    k++;
    await shimInvoke('plugin:aregolandnative|mirror_seal');
    clock += k % 10 === 0 ? 1_500 : 200;
    tickFn();
  }
  const err = sentA[0].error ?? '';
  ok(/aus Hülle mirror_seal×\d+\//.test(err), `an Apple shell answer is named by its command [core] (${/aus .*/.exec(err)?.[0]?.slice(0, 80)})`);
  ok(!err.includes('qqq'), 'never the answer itself');
  stopA();
  ok(UserMessageHandler.prototype.postMessage === nativePost, 'stopping gives the Apple shell its postMessage back');
  delete globalThis.webkit;
}

// 3867: where the browser reports its long frames' scripts, the red names
// them — freund's PC read 13–18 s tasks with next to no store work, and
// nothing in the text said what ran.
{
  let onTask = null;
  let onScript = null;
  const sentF = [];
  const stopF = startPageLoad(async (r) => { sentF.push(r); }, () => clock, () => false, () => null,
    (fn) => { onTask = fn; return () => { onTask = null; }; },
    (fn) => { onScript = fn; return () => { onScript = null; }; });
  ok(typeof onScript === 'function', 'the long-frame reports start');
  let k = 0;
  while (sentF.length === 0) {
    k++;
    if (k === 20) {
      onTask(14_000);
      onScript({ invoker: 'MessagePort.onmessage', sourceFunctionName: 'drain', sourceURL: 'https://dev.example/assets/unterbau-X.js?v=1', sourceCharPosition: 442788, duration: 9_000 });
      onScript({ invoker: 'MessagePort.onmessage', sourceFunctionName: 'drain', sourceURL: 'https://dev.example/assets/unterbau-X.js', sourceCharPosition: 442788, duration: 4_500 });
      onScript({ invoker: 'TimerHandler:setTimeout', sourceFunctionName: '', sourceURL: 'https://dev.example/assets/p2p-Y.js', sourceCharPosition: 77, duration: 400 });
    }
    clock += k === 20 ? 14_000 : 200;
    tickFn();
  }
  const err = sentF[0].error ?? '';
  ok(/lange Skripte: MessagePort\.onmessage → drain unterbau-X\.js:442788×2\/13\.5s, TimerHandler:setTimeout → p2p-Y\.js:77×1\/0\.4s;/.test(err),
    `the long frames' scripts are named by their summed time [core] (${/lange Skripte: [^;]*/.exec(err)?.[0] ?? err.slice(0, 120)})`);
  ok(err.length <= 500, 'the text still fits the server');
  // A hidden page's frames are not counted.
  setVisible(false);
  onScript({ invoker: 'X', sourceFunctionName: 'hiddenWork', duration: 5_000 });
  setVisible(true);
  k = 0;
  while (sentF.length === 1) { k++; if (k === 20) onTask(4_000); clock += k === 20 ? 4_000 : 200; tickFn(); }
  ok(!(sentF[1].error ?? '').includes('hiddenWork'), 'a hidden page\'s scripts are not named');
  stopF();
  ok(onScript === null, 'stopping ends the long-frame reports');
}

// 4402: the tick's own body ran long — the thread was slowed, not the app's
// work — and the heap's largest size against its limit.
{
  let onTask = null;
  const sentM = [];
  let slow = 0, phase = 0, heapUsed = 300 * 1048576;
  const nowM = () => (phase++ === 0 ? clock : clock + slow);
  const tick = () => { phase = 0; tickFn(); };
  const stopM = startPageLoad(async (r) => { sentM.push(r); }, nowM, () => false, () => null,
    (fn) => { onTask = fn; return () => { onTask = null; }; },
    () => null,
    () => ({ usedBytes: heapUsed, limitBytes: 4096 * 1048576 }));
  let k = 0;
  while (sentM.length === 0) {
    k++;
    slow = k % 10 === 0 ? 850 : 2;
    if (k === 15) heapUsed = 3900 * 1048576;
    if (k === 16) heapUsed = 800 * 1048576;
    if (k === 20) onTask(14_000);
    clock += 200;
    tick();
  }
  const err = sentM[0].error ?? '';
  ok(/eigener Takt langsam \d+×\/\d+\.\ds; /.test(err) && !/langsam 0×/.test(err), `a tick whose own body ran long is named [core] (${/eigener Takt[^;]*/.exec(err)?.[0] ?? err.slice(0, 120)})`);
  const n = Number(/langsam (\d+)×/.exec(err)?.[1] ?? -1);
  ok(n === Math.floor(k / 10), `only the ticks that ran long are counted (${n})`);
  ok(/Heap 3900\/4096 MB; /.test(err), `the heap's largest size in the window is named (${/Heap[^;]*/.exec(err)?.[0] ?? 'none'})`);
  ok(err.length <= 500, 'the text still fits the server');
  stopM();
}

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log('all green');
process.exit(0);
