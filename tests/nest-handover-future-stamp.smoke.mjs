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
const ownR = now - 40 * 60_000;
const forged = ownR + 9 * 60_000; // posted before the removal, 9 min ahead of the remover's rotation
ok(handoverStamp(iso(forged), iso(ownR), now, true) === iso(forged + 1), 'remover, forged stamp already past the slack: hand over 1 ms after it [core]');
ok(handoverStamp(iso(forged), iso(ownR), now) === null, 'the same stamp from a non-remover: current [core]');
ok(handoverStamp(iso(ownR + 10 * 60_000), iso(ownR), now, true) === iso(ownR + 10 * 60_000 + 1), 'the band ends exactly at own + 10 min (inside) [core]');
ok(handoverStamp(iso(ownR + 10 * 60_000 + 1), iso(ownR), now, true) === null, 'beyond own + 10 min: genuine, current even for the remover');
ok(handoverStamp(iso(ownR), iso(ownR), now, true) === null, 'remover, same stamp: current');

const src = readFileSync(new URL('../src/app/lib/nest/nest-secret-handover.ts', import.meta.url), 'utf8');
const fn = src.slice(src.indexOf('export async function handOverSecretToNest'), src.indexOf('export async function handOverSecretToNests'));
ok(/const stamp = handoverStamp\(info\?\.rotatedAt, rotatedAt, Date\.now\(\), ownRemoval\);/.test(fn), 'the hand-over asks handoverStamp [core]');
ok(/handOverSecretToNest\(u, true\)/.test(src) && /return \(await handOverSecretToNest\(origin\)\) === "handed"/.test(src), 'only the removal path is the remover; the silent 401 path is not');
ok(/rotated_at: stamp/.test(fn) && /handoverSignedData\(nestId, identity\.deviceId, stamp, sealed\)/.test(fn), 'the envelope, signature and body all carry that stamp');
ok(!/rotated_at: rotatedAt/.test(fn), 'nothing sends the old stamp any more');

console.log(fails === 0 ? '\nALL PASS' : `\n${fails} failed`);
process.exit(fails === 0 ? 0 : 1);
