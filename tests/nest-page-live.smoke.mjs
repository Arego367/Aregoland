// Smoke: the open Nest page reads its state again on its own (5902, from
// 3764ah; card 10 10.60/10.74). Before, the page re-read only while something
// it had started itself was pending — a self-update by the root timer, a new
// version or the relay's outside check stood still („Ja", 1.45) until the page
// was left. Source guard over src/app/components/cloud/NestPage.tsx:
//   1. A beat constant exists and is between 10 s and 60 s.
//   2. The page sets an interval on that beat that calls refresh(), cleared on
//      leaving; it reads only while the page is in view.
//   3. Coming back into view reads at once (visibilitychange).
// Run: node tests/nest-page-live.smoke.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../src/app/components/cloud/NestPage.tsx', import.meta.url), 'utf8');

// 1.
const m = src.match(/const NEST_OPEN_BEAT_MS = ([\d_]+);/);
assert.ok(m, 'NEST_OPEN_BEAT_MS missing — the open Nest page no longer re-reads on its own');
const ms = Number(m[1].replace(/_/g, ''));
assert.ok(ms >= 10_000 && ms <= 60_000, `beat ${ms} ms out of 10–60 s`);

// 2.
const at = src.indexOf('export default function NestPage');
assert.ok(at >= 0, 'NestPage component not found');
const page = src.slice(at);
assert.match(page, /setInterval\(\(\) => \{ if \(visible\(\)\) refresh\(\); \}, NEST_OPEN_BEAT_MS\)/, 'beat interval must call refresh() while in view');
assert.match(page, /clearInterval\(timer\); document\.removeEventListener\("visibilitychange", onVisible\)/, 'beat must stop when the page closes');

// 3.
assert.match(page, /document\.addEventListener\("visibilitychange", onVisible\)/, 'coming back into view must read at once');

console.log('nest-page-live: ok');
