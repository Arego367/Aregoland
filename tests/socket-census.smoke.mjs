// 4247 — the page's count of its WebSockets (src/app/lib/socket-census.ts).
//
// The elternteil iPhone had hours in which no new line came up while HTTP
// answered, ended by a page restart. The census is what tells, next time,
// whether lines pile up in the page and whose: it must count what is still
// open, drop what closed, and name the opening place from the caller's frame
// (not the census or the gate itself).
//
// Lauf:  npx tsx tests/socket-census.smoke.mjs

import { noteSocket, socketCount, socketCensus, originOf, resetSocketCensus } from '../src/app/lib/socket-census.ts';

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? '✓ ' : '✗ ') + label);
  if (!cond) failed++;
};

class FakeSocket extends EventTarget {
  constructor() { super(); this.readyState = 0; }
  open() { this.readyState = 1; }
  close() { this.readyState = 3; this.dispatchEvent(new Event('close')); }
}

// V8 form and WebKit form: the third frame is the caller.
const v8 = 'Error\n    at noteSocket (https://dev.aregoland.eu/assets/index-AbC12345.js:1:100)\n    at new GatedWebSocket (https://dev.aregoland.eu/assets/index-AbC12345.js:1:200)\n    at connect (https://dev.aregoland.eu/assets/space-helper-XyZ.js:3:4567)\n    at x (https://dev.aregoland.eu/assets/index-AbC12345.js:9:9)';
ok('V8: the caller after census and gate', originOf(v8) === 'space-helper-XyZ.js:3:4567');
const wk = 'noteSocket@https://dev.aregoland.eu/assets/index-A.js:1:100\nGatedWebSocket@https://dev.aregoland.eu/assets/index-A.js:1:200\nopenLine@https://dev.aregoland.eu/assets/catalog-B.js:7:89\n@https://dev.aregoland.eu/assets/catalog-B.js:8:1';
ok('WebKit: the caller after census and gate', originOf(wk) === 'catalog-B.js:7:89');
ok('no stack: a question mark', originOf(undefined) === '?');

resetSocketCensus();
const a = new FakeSocket(); noteSocket(a, wk); a.open();
const b = new FakeSocket(); noteSocket(b, wk); b.open();
const c = new FakeSocket(); noteSocket(c, v8);
let n = socketCount();
ok('two open, one connecting, three made', n.open === 2 && n.connecting === 1 && n.closing === 0 && n.made === 3);
const words = socketCensus();
ok('the census names the most frequent opener first', /2 offen, 1 im Aufbau, 0 schließend, 3 seit Start \(catalog-B\.js:7:89 ×2, space-helper-XyZ\.js:3:4567 ×1\)/.test(words));
a.close();
c.readyState = 2;
n = socketCount();
ok('a closed socket leaves, a closing one is counted as closing', n.open === 1 && n.connecting === 0 && n.closing === 1 && n.made === 3);
ok('a closed socket is no longer named as an opener', /\(catalog-B\.js:7:89 ×1, space-helper-XyZ\.js:3:4567 ×1\)/.test(socketCensus()));
c.readyState = 3; // closed without its event
n = socketCount();
ok('closed without the event: gone at the next count', n.open === 1 && n.closing === 0);
ok('closed without the event: no longer named either', /\(catalog-B\.js:7:89 ×1\)$/.test(socketCensus()));

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log('\nall green');
