// Check run (4887c): the „olm frame unreadable" trail line is limited by time.
// 13.11.2026 a peer streamed ~20 frames/s on an Olm session the receiver lacked;
// the old every-twentieth sampling still wrote ~360 lines in two minutes and
// pushed every other line out of the 240-entry connection trail.
//
// Runs as:  npx tsx tests/olm-unreadable-log.smoke.mjs

import { readFileSync } from 'node:fs';

const { unreadableLogDue, UNREADABLE_LOG_EVERY_MS } = await import('../src/app/lib/olm/unreadable-log.ts');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

// The flood of 13.11: 20 frames a second for two minutes.
const st = {};
let written = 0;
const firstThree = [];
for (let i = 0; i < 2400; i++) {
  const due = unreadableLogDue(st, 1_000 + i * 50);
  if (due) written++;
  if (i < 3) firstThree.push(due);
}
ok(firstThree.every(Boolean), 'the first three frames are each written');
ok(st.count === 2400, 'every frame is counted');
ok(written <= 3 + Math.ceil(120_000 / UNREADABLE_LOG_EVERY_MS), `two minutes of flood write few lines (${written})`);
ok(written >= 3 + 3, 'the flood is still named while it lasts');

// A frame after a quiet spell is written again.
const quiet = { count: 10, loggedAt: 0 };
ok(!unreadableLogDue(quiet, UNREADABLE_LOG_EVERY_MS - 1), 'inside the window: not written');
ok(unreadableLogDue(quiet, UNREADABLE_LOG_EVERY_MS + 1), 'past the window: written');

// The manager uses it at the unreadable line.
const src = readFileSync(new URL('../src/app/lib/p2p-manager.ts', import.meta.url), 'utf8');
const at = src.indexOf("'olm frame unreadable'");
const before = src.slice(Math.max(0, at - 600), at);
ok(at > 0 && before.includes('unreadableLogDue('), 'p2p-manager writes the line only when unreadableLogDue says so');
ok(!/n % 20 === 0/.test(src), 'the count sampling is gone');

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log('olm-unreadable-log: all green');
