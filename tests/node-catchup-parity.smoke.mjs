// 3510k — the node picks what a member misses exactly as a peer does.
//
// `daemon/chat-catchup.js` writes the app's catch-up selection again (the
// daemon is its own package and cannot import `src/`). Two copies of one rule
// drift apart unless something holds them together — this does: the same
// fingerprints for every id, the same `have` parsing, and for random histories,
// `have` lists and lower bounds the same picks and the same „more" as
// `src/app/lib/gossip.ts`. If the node answered differently, a member's app
// would ask again and again for what the node believes it already has.
//
// Run: `npx tsx tests/node-catchup-parity.smoke.mjs`.

import {
  haveFingerprint as appFp, parseHaveSketch as appParse, computeGapAnswer as appGap,
  computeBackfill as appBackfill, BACKFILL_MAX as APP_MAX,
} from '../src/app/lib/gossip.ts';
import {
  haveFingerprint as nodeFp, parseHaveSketch as nodeParse, computeGapAnswer as nodeGap,
  computeBackfill as nodeBackfill, BACKFILL_MAX as NODE_MAX,
} from '../daemon/chat-catchup.js';

let ok = 0, fail = 0;
function expect(cond, label) {
  if (cond) { ok++; console.log(`✓ ${label}`); }
  else { fail++; console.error(`✗ ${label}`); }
}

// A seeded generator — the run is the same every time.
let seed = 3510;
const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 2 ** 32);

expect(APP_MAX === NODE_MAX, `the same batch size (${APP_MAX})`);

const ids = Array.from({ length: 2000 }, (_, i) => (i % 3 === 0 ? crypto.randomUUID() : `msg-${i}-${Math.floor(rnd() * 1e9)}`));
expect(ids.every((id) => appFp(id) === nodeFp(id)), 'the same fingerprint for 2000 ids');

const sketches = ['', 'abc', '0123456789ab', 'ABCDEF012345', '0123456789ab0123456789a', 'zz3456789abc', 7, null, ids.slice(0, 40).map(appFp).join('')];
expect(sketches.every((s) => JSON.stringify(appParse(s) && [...appParse(s)]) === JSON.stringify(nodeParse(s) && [...nodeParse(s)])),
  'the same have parsing, odd input included');

let same = 0, rounds = 300;
for (let r = 0; r < rounds; r++) {
  const n = Math.floor(rnd() * 180);
  const base = Date.UTC(2026, 9, 21);
  const hist = Array.from({ length: n }, (_, i) => ({ id: `p-${r}-${i}`, timestamp: new Date(base + Math.floor(rnd() * 864e5)).toISOString() }))
    .sort((a, b) => (a.timestamp < b.timestamp ? -1 : a.timestamp > b.timestamp ? 1 : 0));
  const have = new Set(hist.filter(() => rnd() < 0.6).map((m) => appFp(m.id)));
  const wantFrom = rnd() < 0.4 && n > 0 ? hist[Math.floor(rnd() * n)].timestamp : null;
  const mark = rnd() < 0.5 && n > 0 ? hist[Math.floor(rnd() * n)].timestamp : null;
  const asNode = hist.map((m) => ({ id: m.id, ts: m.timestamp }));
  const a = appGap(hist, have, wantFrom, APP_MAX);
  const b = nodeGap(asNode, have, wantFrom, NODE_MAX);
  const c = appBackfill(hist, mark);
  const d = nodeBackfill(asNode, mark);
  if (a.beyond === b.beyond
    && JSON.stringify(a.send.map((m) => m.id)) === JSON.stringify(b.send.map((m) => m.id))
    && JSON.stringify(c.map((m) => m.id)) === JSON.stringify(d.map((m) => m.id))) same++;
}
expect(same === rounds, `the same picks and the same „more" in ${rounds} random histories (${same})`);

console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
