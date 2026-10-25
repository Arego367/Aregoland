// Smoke test for 3005q S2 (app half) — a Nest stamp from the future does not
// make this device's real rotation look old.
//
// Review 3040 (cd53b5cf): a linked device about to be removed posts its own
// secret to the Nest stamped up to 10 min ahead (the Nest's FUTURE_SLACK). The
// owner removes it and rotates; the app saw the Nest's newer stamp and said
// „current" (or got 409), so the Nest kept the removed device's secret and the
// remaining devices got 401. The daemon now keeps min(stamp, arrival)
// (tests/nest-rotation.smoke.mjs §8) — but an installed Nest never updates
// itself, so the app hands over stamped just after a future stamp.
//
// Run: `npx tsx tests/nest-handover-future-stamp.smoke.mjs`.

import { readFileSync } from 'node:fs';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};

// 3835l (card 10): the Nest pieces' rules run in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { handoverStamp } = await import('../src/app/lib/nest/nest-secret-handover.ts');

let fails = 0;
function ok(cond, label) {
  if (cond) console.log(`ok: ${label}`);
  else { fails++; console.log(`FAIL: ${label}`); }
}

const now = Date.parse('2026-10-08T10:00:00.000Z');
const own = '2026-10-08T10:00:00.000Z';
const iso = (ms) => new Date(ms).toISOString();

ok(handoverStamp(undefined, own, now) === own, 'Nest without a stamp: hand over with own stamp');
ok(handoverStamp(iso(now - 3600_000), own, now) === own, 'older Nest stamp: hand over with own stamp');
ok(handoverStamp(own, own, now) === null, 'same stamp: current');
ok(handoverStamp(iso(now - 1000), iso(now - 5000), now) === null, 'a genuinely newer rotation (in the past): current');
ok(handoverStamp(iso(now + 30_000), own, now) === null, 'within the clock slack: current');
const ahead = now + 8 * 60_000;
ok(handoverStamp(iso(ahead), own, now) === iso(ahead + 1), 'a stamp from the future: hand over 1 ms after it [core]');

// 3004t: a Nest from before 3005q keeps the forged stamp; once real time has
// passed it, only the REMOVER (whose secret was made after the removal) hands
// over past a stamp within the Nest's 10 min slack of its own rotation. A
// device that may be lagging keeps „current" — it cannot know its secret is
// the newest (two removals within 10 min).
// 3004x: and only right after its rotation (2 min) — a retry pressed later
// may meet another device's genuine newer rotation.
const ownR = now - 30_000;            // the remover rotated 30 s ago
const forged = ownR + 80_000;         // posted before the removal; already within the 60 s clock slack
ok(handoverStamp(iso(forged), iso(ownR), now, true) === iso(forged + 1), 'remover right after its rotation, forged stamp past the slack: hand over 1 ms after it [core]');
ok(handoverStamp(iso(forged), iso(ownR), now) === null, 'the same stamp from a non-remover: current [core]');
ok(handoverStamp(iso(ownR), iso(ownR), now, true) === null, 'remover, same stamp: current');
const later = ownR + 5 * 60_000;      // „Schlüssel übergeben" pressed 5 min after the rotation
const genuine = ownR + 4 * 60_000;    // another device removed a second device and handed over
ok(handoverStamp(iso(genuine), iso(ownR), later, true) === null, 'retry minutes later meets a genuine newer rotation in the band: current [core]');
ok(handoverStamp(iso(ownR + 60_000), iso(ownR), ownR + 2 * 60_000, true) === iso(ownR + 60_001), 'the remover window ends exactly at own + 2 min (inside)');
ok(handoverStamp(iso(ownR + 60_000), iso(ownR), ownR + 2 * 60_000 + 1, true) === null, 'one ms after the remover window: current');

const src = readFileSync(new URL('../src/app/lib/nest/nest-secret-handover.ts', import.meta.url), 'utf8');
const fn = src.slice(src.indexOf('export async function handOverSecretToNest'), src.indexOf('export async function handOverSecretToNests'));
ok(/const stamp = handoverStamp\(info\?\.rotatedAt, rotatedAt, Date\.now\(\), ownRemoval\);/.test(fn), 'the hand-over asks handoverStamp [core]');
// 3712d keeps the result of the silent call (a cancelled signature may retry) —
// what counts is that the call inside handOverAfterUnauthorized names no remover.
const silent = src.slice(src.indexOf('export async function handOverAfterUnauthorized'), src.indexOf('export function handoverRefusalKey'));
ok(/handOverSecretToNest\(u, true\)/.test(src) && /await handOverSecretToNest\(origin\)/.test(silent) && !/handOverSecretToNest\(origin, /.test(silent), 'only the removal path is the remover; the silent 401 path is not');
ok(/rotated_at: stamp/.test(fn) && /handoverSignedData\(nestId, identity\.deviceId, stamp, sealed\)/.test(fn), 'the envelope, signature and body all carry that stamp');
ok(!/rotated_at: rotatedAt/.test(fn), 'nothing sends the old stamp any more');

console.log(fails === 0 ? '\nALL PASS' : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
